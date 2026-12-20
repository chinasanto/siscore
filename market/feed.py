import csv,json,time,sys,os,math
from pathlib import Path
ROOT=Path(os.environ['CTA_MARKET_DIR'])
config=ROOT/'ctp.json'
while not config.exists():time.sleep(15)
stamp=config.stat().st_mtime
generation=(ROOT/'current').resolve()
x=json.loads(config.read_text())
if 'sealed' in x:
 try:from cryptography.fernet import Fernet
 except ImportError:
  sys.path.append('/usr/lib/python3/dist-packages')
  from cryptography.fernet import Fernet
 x=json.loads(Fernet((ROOT/'.simnow-feed.key').read_bytes()).decrypt(x['sealed'].encode()))
if x.get('public') is not True:raise SystemExit('Public permission missing')
from openctp_ctp import mdapi as m
dominant=set(json.loads((generation/'main.json').read_text())['contracts'].values())
ids={r['trading_code']:r['order_book_id'] for r in csv.DictReader((generation/'catalog.csv').open()) if r['order_book_id'] in dominant}
def save(path,data):
 tmp=path.with_suffix('.next')
 tmp.write_text(json.dumps(data))
 tmp.replace(path)
# Retain the last observed tick in the final minute of each night session.
ends={r['order_book_id']:r['trading_hours'].split(',')[0][-5:] for r in csv.DictReader((generation/'catalog.csv').open()) if r.get('trading_hours','').startswith('21:')}
night_file=ROOT/'night-final.json'
try:night=json.loads(night_file.read_text())
except (FileNotFoundError,ValueError):night={}
def record_night(code,stamp,trading,price,oi):
 import datetime as dt
 end=ends.get(code)
 if not end or not (0<oi<1e12) or not trading.isdigit() or len(trading)!=8:return
 if stamp[:5] not in (end,{'23:00':'22:59','01:00':'00:59','02:30':'02:29'}.get(end)):return
 now=dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))
 if abs(now.hour*3600+now.minute*60+now.second-int(stamp[:2])*3600-int(stamp[3:5])*60-int(stamp[6:8]))>90:return
 if code not in night or (trading,stamp)>=tuple(night[code][:2]):night[code]=[trading,stamp,price,oi]
class Feed(m.CThostFtdcMdSpi):
 def __init__(self):
  super().__init__();self.state='连接中';self.quotes={}
 def OnFrontConnected(self):
  req=m.CThostFtdcReqUserLoginField()
  req.BrokerID=x['broker'];req.UserID=x['user'];req.Password=x['password']
  self.state='登录中';api.ReqUserLogin(req,1)
 def OnFrontDisconnected(self,reason):
  self.state='已断开，等待重连';self.quotes={}
 def OnRspUserLogin(self,login,info,req,last):
  if info and info.ErrorID:self.state='登录失败 '+str(info.ErrorID);return
  self.state='等待行情'
  if api.SubscribeMarketData([v.encode() for v in ids],len(ids)):self.state='订阅失败'
 def OnRspSubMarketData(self,inst,info,req,last):
  if info and info.ErrorID:self.state='订阅错误 '+str(info.ErrorID)
 def OnRtnDepthMarketData(self,d):
  price=d.LastPrice
  if self.state not in ('等待行情','已接收行情') and not self.state.startswith('订阅错误'):return
  if 0<price<1e12 and d.InstrumentID in ids:
   trading=getattr(d,'TradingDay','') or ''
   action=getattr(d,'ActionDay','') or ''
   prev=self.quotes.get(ids[d.InstrumentID])
   if prev and trading and prev[3] and trading<prev[3]:return
   self.quotes[ids[d.InstrumentID]]=[price,d.UpdateTime,time.time(),trading,action]
   self.state='已接收行情'
   try:record_night(ids[d.InstrumentID],d.UpdateTime,trading,price,d.OpenInterest)
   except Exception:pass
if __name__=='__main__':
 persisted=night.copy()
 feed=Feed();api=m.CThostFtdcMdApi.CreateFtdcMdApi(str(ROOT/'ctp-'))
 api.RegisterSpi(feed);api.RegisterFront(x['front']);api.Init()
 while config.exists() and config.stat().st_mtime==stamp and generation==(ROOT/'current').resolve():
  if night!=persisted:
   try:
    updated=night.copy();save(night_file,updated);persisted=updated
   except OSError:pass
  save(ROOT/'live.json',dict(state=feed.state,quotes=feed.quotes.copy(),time=time.time()));time.sleep(2)
 api.Release()
