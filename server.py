from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
import csv,json,sqlite3,argparse,accounts,os
from knowledge import notes
from market import api as market_api
import threading,integrations,billing
from market import personal
from http.cookies import SimpleCookie
ROOT=Path(__file__).resolve().parent
def records(name):
    if not (ROOT/'outputs'/name).exists():return []
    with (ROOT/'outputs'/name).open() as f:return list(csv.DictReader(f))
meta={r['order_book_id']:r for r in records('期货合约目录.csv')}
ticks={r['order_book_id']:r['tick_size'] for r in records('最新合约最小价位.csv')}
def connect():
    return sqlite3.connect((ROOT/'outputs'/'期货日线.sqlite').as_uri()+'?mode=ro',uri=True)
def universe(expanded=False):
    global meta,ticks
    if os.getenv('CTA_MARKET_SNAPSHOT')=='1':
        import gzip
        with gzip.open(ROOT/'outputs'/('universe'+str(int(bool(expanded)))+'.json.gz'),'rt') as source:
            return json.load(source)
    meta={r['order_book_id']:r for r in records('期货合约目录.csv')}
    ticks={r['order_book_id']:r['tick_size'] for r in records('最新合约最小价位.csv')}
    if not meta or not (ROOT/'outputs'/'期货日线.sqlite').exists():return []
    db=connect()
    try:
        latest=db.execute('select max(day) from bars').fetchone()[0]
        mapping=json.loads((ROOT/'outputs'/'主力合约映射.json').read_text())
        dominant=mapping['contracts'] if mapping['day']==latest else {}

        result=[]
        for code,price,volume in db.execute('select contract,close,volume from bars where day=? and close>0 order by volume desc,contract',(latest,)):
            r=meta[code]; product=r['underlying_symbol']
            is_main=dominant.get(product)==code
            if not expanded and not is_main:continue
            bars=db.execute('select open,high,low,close,volume,open_interest from bars where contract=? and close>0 order by day desc limit 41',(code,)).fetchall()
            closes=[r[3] for r in bars]
            scores=[]
            for d in (1,-1):
                if len(closes)<41:scores.append([None]*3);continue
                ma={n:sum(closes[:n])/n for n in (5,10,20,40)}
                slopes=[(ma[n]-sum(closes[1:n+1])/n)*d for n in (20,40)]
                scores.append([10*int(min(slopes)>0),10*int(all((price-ma[n])*d>0 for n in (20,40))),10*int(all((ma[a]-ma[b])*d>0 for a,b in ((5,10),(10,20),(20,40))))])
            result.append(dict(bars=bars,dominant=is_main,code=code,name=r['symbol'],product=product,day=latest,close=price,volume=volume,scores=scores,multiplier=r['contract_multiplier'],tick=ticks.get(code)))
        return result
    finally:db.close()
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):super().__init__(*args,directory=str(ROOT/'web'),**kwargs)
    def log_message(self,*args):pass
    def identity(self):
        u=accounts.session(self)
        uid=u[0] if u else 0
        if self.headers.get('X-CTA-User',str(uid))!=str(uid):
            self.send_error(409);return None
        guest=SimpleCookie(self.headers.get('Cookie','')).get('cta_guest')
        self.owner=uid or (guest.value if guest else '') or 'temporary'
        return uid
    def do_POST(self):
        if self.path=='/api/billing/notify':return billing.handle(self)
        origin=os.getenv('CTA_PUBLIC_ORIGIN') or 'http://'+self.headers.get('Host','')
        if self.headers.get('Origin')!=origin or self.headers.get('Content-Type')!='application/json':return self.send_error(403)
        if self.path.startswith('/api/billing/'):return billing.handle(self)
        if self.path in ('/api/sync','/api/connections','/api/market/repair') and not personal.is_admin(accounts.session(self)):
            return accounts.reply(self,{'error':'仅超级管理员可操作'},403)
        if market_api.base and self.path=='/api/market/repair':return market_api.repair(self)
        if self.path=='/api/ctp':return personal.handle(self)
        if self.path.startswith('/api/account/'):return accounts.post(self)
        if self.path not in ('/api/sync','/api/connections','/api/notes'):return self.send_error(404)
        uid=self.identity()
        if uid is None:return
        if self.path=='/api/notes' and uid and not accounts.allowed(uid,'notes'):return accounts.reply(self,{'error':'无知识库写入权限'},403)
        if not uid and self.path in ('/api/notes','/api/sync'):return self.send_error(401)
        try:
            length=int(self.headers.get('Content-Length','0'))
            if self.path=='/api/sync':
                import re
                if not 0<length<8000000:raise ValueError()
                obj=json.loads(self.rfile.read(length))
                if not isinstance(obj,dict) or not re.fullmatch('[a-f0-9]{64}',str(obj.get('id',''))):raise ValueError()
                folder=accounts.DATA/str(uid)/"sync";folder.mkdir(parents=True,exist_ok=True)
                path=folder/(obj['id']+'.json')
                if 'payload' in obj:
                    if not isinstance(obj['payload'],str) or not re.fullmatch('[A-Za-z0-9+/=]+',obj['payload']):raise ValueError()
                    integrations.save(path,{'payload':obj['payload']})
                    self.send_response(204);self.end_headers();return
                if not path.exists():return self.send_error(404)
                data=path.read_bytes();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
            if self.path=='/api/connections':
                if os.getenv('CTA_OFFLINE_COPY'):return self.send_error(403)
                if self.client_address[0] not in ('127.0.0.1','::1') or self.headers.get('Host','').split(':')[0] not in ('127.0.0.1','localhost'):return self.send_error(403)
                if not 0<length<=8192:raise ValueError()
                try:
                    data=json.loads(self.rfile.read(length))
                    if data.get('action') not in ('config','daily') or any(k in data for k in ('front','user','broker','password')):return self.send_error(403)
                    integrations.action(data,self.owner)
                except (TypeError,KeyError,ValueError,AttributeError,OSError):return self.send_error(400)
                self.send_response(204);self.end_headers();return
            if self.path=='/api/notes':
                if not 0<length<=2000000:return self.send_error(413)
                try:notes(json.loads(self.rfile.read(length)),read_back=False,database=accounts.DATA/f"notes-{uid}.sqlite")
                except (KeyError,AttributeError,TypeError,ValueError):return self.send_error(400)
                self.send_response(204);self.end_headers();return
        except (ValueError,TypeError,KeyError):return self.send_error(400)
    def do_GET(self):
        if self.path.startswith('/api/billing/'):return billing.handle(self)
        url=urlsplit(self.path)
        if url.path=='/api/macro/scores':
            from macro.service import scores
            return scores(self,parse_qs(url.query).get('product',['summary'])[0])
        if url.path in ('/api/macro','/api/macro/quality'):
            from macro.service import snapshot
            local=not os.getenv('CTA_OFFLINE_COPY') and not os.getenv('CTA_PUBLIC_ORIGIN') and self.server.server_address[0] in ('127.0.0.1','::1') and self.headers.get('Host','').split(':')[0] in ('localhost','127.0.0.1')
            user=accounts.session(self)
            if self.headers.get('X-CTA-User',str(user[0] if user else 0))!=str(user[0] if user else 0):return self.send_error(409)
            readers=accounts.DATA/'macro'/'readers.txt'
            staff=bool(user and readers.is_file() and user[1].casefold() in {line.strip().casefold() for line in readers.read_text().splitlines()})
            admin=False
            if user:
                with accounts.db() as db:
                    if db.execute("select 1 from sqlite_master where type='table' and name='superusers'").fetchone():
                        admin=bool(db.execute('select 1 from superusers where uid=? and email=lower(?) and uid not in (select uid from test_users)',user[:2]).fetchone())
            if url.path=='/api/macro/quality' and not admin:
                return accounts.reply(self,{'error':'仅超级用户可查看数据质量'},403)
            series=parse_qs(url.query).get('series',[''])[0]
            result=snapshot(series,local,staff or admin)
            if not series:
                result['superuser']=admin
                if not admin:
                    result.pop('logs',None)
                    for m in result['items']:
                        m.pop('checked',None)
                        m.pop('job',None)
            return accounts.reply(self,result)
        if market_api.base and url.path.startswith('/market-v/'):return market_api.public(self,url.path)
        if market_api.base and (url.path.startswith('/api/market/') or url.path in ('/api/universe','/api/bars')):return market_api.read(self,url)
        if url.path=='/api/connections' and not personal.is_admin(accounts.session(self)):return accounts.reply(self,{'error':'仅超级管理员可操作'},403)
        if url.path in ('/api/account/users','/api/account','/api/account/history','/api/account/strategies'):return accounts.get(self,url.path,parse_qs(url.query))
        if url.path in ('/api/notes','/api/connections'):
            uid=self.identity()
            if uid is None:return
        if url.path=='/api/universe':data=universe(parse_qs(url.query).get('expanded')==['1'])
        elif url.path=='/api/notes':
            query=parse_qs(url.query)
            if not uid:return accounts.reply(self,[])
            data=notes(database=accounts.DATA/f"notes-{uid}.sqlite",summary=query.get('summary')==['1'],note_id=query.get('id',[None])[0])
            if data is None:return self.send_error(404)
        elif url.path=='/api/connections':data=integrations.status(self.owner)


        elif url.path=='/api/bars':
            code=parse_qs(url.query).get('contract',[''])[0]
            if code not in meta:return self.send_error(404)
            db=connect()
            try:
                db.row_factory=sqlite3.Row
                data=[dict(r) for r in db.execute('select * from bars where contract=? order by day',(code,))]
            finally:db.close()
        else:return super().do_GET()
        payload=json.dumps(data,ensure_ascii=False,allow_nan=False).encode()
        self.send_response(200);self.send_header('Content-Type','application/json;charset=utf-8');self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--host',default='127.0.0.1');parser.add_argument('--port',default=8765,type=int);args=parser.parse_args()
    http=ThreadingHTTPServer((args.host,args.port),Handler)

    if not os.getenv('CTA_OFFLINE_COPY'):threading.Thread(target=integrations.loop,daemon=True).start()
    threading.Thread(target=personal.sweep,daemon=True).start()
    http.serve_forever()
