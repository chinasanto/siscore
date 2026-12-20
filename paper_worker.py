"""Read-only market replay. No CTP credentials, quotes or order interface."""
import gzip,json,os,subprocess,time,re
from pathlib import Path
from accounts import db,access
NODE=Path(__file__).parent/'market/paper.cjs'
def value(c,u,k):
    r=c.execute('select v from prefs where uid=? and k=?',(u,k)).fetchone()
    return r[0] if r else None

def step(u,k,cmd,market,macro,day):
    sid=k[len('desk-cloud-'):]
    if not re.fullmatch('[a-f0-9]{32}',sid):return
    key='paper-result/'+sid
    with db() as c:
        flags=access(c,u)[0]
        if not flags['login'] or not flags['strategies']:return
        task=json.loads(cmd)
        if task.get('state')!='run' or not re.fullmatch('[a-f0-9-]{36}',task.get('token','')):return
        old=json.loads(value(c,u,key) or '{}')
        if old.get('token')!=task['token']:old={'token':task['token'],'start':day}
        if old.get('end','')>=day or (old.get('error') and time.time()-old.get('checked',0)<900):return
        row=c.execute('select body from strategies where uid=? and id=?',(u,sid)).fetchone()
        if not row:return
        f=json.loads(gzip.decompress(row[0]))['facts']
        prefs={name:value(c,u,name) for name in ('cta-entry-session','cta-execution-v1','cta-macro-by-product','cta-macro-templates-v1')}
    try:
        ids=[l['product'] for l in f['samples']] if f['version']=='portfolio-v1' else [f['product']]
        if not 1<=len(ids)<=20:raise ValueError()
        if prefs.get('cta-entry-session')=='"day"' and day>'2026-12-17':
            # Never freeze an unfinalized previous entry into the running digest.
            daily=json.loads((NODE.parent.parent/'web/day32/updates.json').read_text())
            if not any(x[2]==day and x[5] for rows in daily.values() for x in rows):return
        args=dict(ids=ids,facts=f,prefs=prefs,market=str(market),macro=str(macro),day=day,start=old['start'])
        r=subprocess.run(['node','--max-old-space-size=640',str(NODE)],input=json.dumps(args),text=True,capture_output=True,timeout=35,env={'PATH':os.environ['PATH']})
        if r.returncode:
            old['error']='模型或数据不可用，请检查日线、宏观留档及模型兼容性。'
        else:
            result=json.loads(r.stdout)
            points=result.pop('points')
            import hashlib
            def digest(n):
                is_day=prefs.get('cta-entry-session')=='"day"'
                a=[leg[:max(0,n-1) if is_day else n] for leg in points]
                return hashlib.sha256(json.dumps(['day-v1',a] if is_day else a).encode()).hexdigest()
            if old.get('digest') and old['digest']!=digest(len(old['days'])):
                old['error']='历史评分已修订，保留原结果，需核对后重新启动。'
            elif any(not leg or leg[-1][0]!=day for leg in points) or result['days'][-1]!=day:
                old['error']='日线尚未对齐，保留上次结果。'
            else:old.update(result,end=day,digest=digest(len(result['days'])),error='')
    except Exception:old['error']='模拟未完成，保留上次结果。'
    old['checked']=int(time.time())
    with db() as c:
        c.execute('begin immediate')
        if value(c,u,k)==cmd and c.execute('select 1 from strategies where uid=? and id=?',(u,sid)).fetchone():
            c.execute('insert or replace into prefs values(?,?,?)',(u,key,json.dumps(old,allow_nan=False)))
def main():
    market=(Path(os.environ['CTA_MARKET_DIR'])/'current').resolve()
    macro=(Path(os.environ['CTA_PRIVATE_DIR'])/'macro/scores/current').resolve()
    day=json.loads((market/'status.json').read_text())['day']
    with db() as c:
        jobs=c.execute("select uid,k,v from prefs where k glob 'desk-cloud-*'").fetchall()
        c.execute("delete from prefs where k glob 'paper-result/*' and not exists (select 1 from strategies where strategies.uid=prefs.uid and strategies.id=substr(prefs.k,14))")
    for job in jobs:
        try:step(*job,market,macro,day)
        except (ValueError,KeyError,TypeError,AttributeError):continue
if __name__=='__main__':main()
