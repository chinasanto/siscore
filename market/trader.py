"""Private CTP process. Only explicit, confirmed limit requests reach the broker."""
import hashlib,os,sys,json,threading,time,math,re
from decimal import Decimal
from openctp_ctp import tdapi as api

fields={
 'funds':('TradingAccount','AccountID CurrencyID Balance Available CurrMargin FrozenMargin'),
 'positions':('InvestorPosition','InstrumentID PosiDirection Position TodayPosition PositionProfit SettlementPrice PreSettlementPrice'),
 'orders':('Order','InstrumentID OrderRef Direction CombOffsetFlag LimitPrice VolumeTotalOriginal VolumeTraded OrderStatus StatusMsg ExchangeID OrderSysID TradingDay FrontID SessionID'),
 'trades':('Trade','InstrumentID TradeID Direction OffsetFlag Price Volume TradeTime ExchangeID OrderSysID TradingDay OrderRef'),
 'instrument':('Instrument','InstrumentID ExchangeID ProductClass IsTrading PriceTick MaxLimitOrderVolume MinLimitOrderVolume'),
 'settlement':('SettlementInfoConfirm','ConfirmDate')}
class Gateway(api.CThostFtdcTraderSpi):
 def __init__(self,cfg):
  super().__init__();self.cfg=cfg;self.front=cfg['config'];self.event=threading.Event();self.seq=0;self.connected=False;self.failed=False;self.orders={};self.next_query=0
  self.api=api.CThostFtdcTraderApi.CreateFtdcTraderApi()
  self.api.RegisterSpi(self);self.api.SubscribePrivateTopic(api.THOST_TERT_QUICK)
  self.api.RegisterFront(self.front['front']);self.api.Init()
 def request(self,name,**kw):
  obj=getattr(api,'CThostFtdc'+name+'Field')()
  for k,v in kw.items():setattr(obj,k,v)
  return obj
 def done(self,msg=''):
  self.error=msg;self.event.set()
 def check(self,info):
  if info and info.ErrorID:self.done('柜台错误 '+str(info.ErrorID));return False
  return True
 def OnFrontConnected(self):
  if self.failed:return
  if self.front.get('auth'):
   r=self.request('ReqAuthenticate',BrokerID=self.front['broker'],UserID=self.cfg['user'],AppID=self.front['app'],AuthCode=self.front['auth'])
   if self.api.ReqAuthenticate(r,0):self.done('认证请求失败')
  else:self.login()
 def OnRspAuthenticate(self,r,info,i,last):
  if self.check(info):self.login()
 def login(self):
  r=self.request('ReqUserLogin',BrokerID=self.front['broker'],UserID=self.cfg['user'],Password=self.cfg.pop('password',''))
  if self.api.ReqUserLogin(r,0):self.done('登录请求失败')
 def OnRspUserLogin(self,r,info,i,last):
  if not self.check(info):return
  if not r or r.UserID!=self.cfg['user'] or r.BrokerID!=self.front['broker']:return self.done('登录身份不匹配')
  self.front_id=r.FrontID;self.session_id=r.SessionID;self.ref=int(r.MaxOrderRef.strip() or 0);self.day=r.TradingDay;self.connected=True;self.done()
 def OnFrontDisconnected(self,reason):
  self.failed=True;self.connected=False;self.done('柜台连接已断开，请重新登录')
 def OnRspError(self,info,i,last):
  if i==self.seq:self.check(info)
 def wait(self):
  if not self.event.wait(12):self.failed=True;raise ValueError('柜台响应超时，请断开后重新登录')
  if self.error:raise ValueError(self.error)
 def response(self,r,info,i,last):
  if self.failed or i!=self.seq or not self.check(info):return
  if r:
   if getattr(r,'InvestorID',self.cfg['user'])!=self.cfg['user'] or getattr(r,'AccountID',self.cfg['user'])!=self.cfg['user']:return self.done('账户回报不匹配')
   self.rows.append({k:getattr(r,k) for k in fields[self.kind][1].split()})
  if last:self.done()
 def query(self,kind,**kw):
  time.sleep(max(0,self.next_query-time.monotonic()));self.next_query=time.monotonic()+1.1
  self.seq+=1;self.rows=[];self.kind=kind;self.event.clear()
  name='Qry'+fields[kind][0]
  if kind!='instrument':kw.update(BrokerID=self.front['broker'],InvestorID=self.cfg['user'])
  if getattr(self.api,'Req'+name)(self.request(name,**kw),self.seq):raise ValueError('查询请求未被接受，请稍后重试')
  self.wait();return self.rows
 def ticket(self,day,front,session,ref):
  parts=[self.front['broker'],self.cfg['user'],day,front,session,str(ref).strip()]
  return hashlib.sha256(json.dumps(parts).encode()).hexdigest()
 def command(self,d):
  if d['op']=='connect':
   self.wait();return dict(message='已登录 · 交易日 '+self.day)
  if self.failed or not self.connected:raise ValueError('请重新连接账户')
  op=d['op']
  if op=='snapshot':
   funds=[x for x in self.query('funds') if x['CurrencyID']=='CNY']
   if len(funds)!=1:raise ValueError('无法唯一确认人民币账户')
   positions=self.query('positions')
   orders=self.command(dict(op='orders'))['rows']
   trades=self.command(dict(op='trades'))['rows']
   return dict(day=self.day,fund={k:v for k,v in funds[0].items() if k!='AccountID'},positions=positions,orders=orders,trades=trades)
  if op=='ping':return {'connected':True}
  if op in ('funds','positions','trades','orders'):
   rows=self.query(op)
   if op in ('orders','trades'):
    orders=rows if op=='orders' else self.query('orders')
    def key(row):
     return (row['TradingDay'],row['ExchangeID'],row['OrderSysID'].strip(),row['InstrumentID'],row['OrderRef'].strip(),row['Direction'])
    matches={}
    for row in orders:
     row['ticket']=self.ticket(row['TradingDay'],row['FrontID'],row['SessionID'],row['OrderRef'])
     if row['OrderSysID'].strip():matches.setdefault(key(row),set()).add(row['ticket'])
    if op=='trades':
     for row in rows:
      tickets=matches.get(key(row),set())
      if len(tickets)==1:row['ticket']=next(iter(tickets))
   if op=='orders':
    self.orders={}
    for row in rows:
     if row['OrderStatus'] in ('1','3') and row['OrderSysID'].strip():
      key=row['ExchangeID']+'-'+row['OrderSysID'].strip();self.orders[key]=row.copy();row['key']=key
   return dict(rows=rows)
  preview=op=='preview';q=d['request'] if preview else d
  ids=dict(BrokerID=self.front['broker'],UserID=self.cfg['user'],InvestorID=self.cfg['user'])
  if q['op']=='cancel':
   r=self.orders.get(q['key'])
   if not r:raise ValueError('请重新查询可撤委托')
   if preview:return dict(message='撤销 '+r['InstrumentID']+' · '+q['key'])
   order=self.request('InputOrderAction',**ids,ExchangeID=r['ExchangeID'],OrderSysID=r['OrderSysID'],InstrumentID=r['InstrumentID'],ActionFlag='0')
   self.seq+=1;result=self.api.ReqOrderAction(order,self.seq);self.orders.pop(q['key'],None)
  elif q['op']=='order':
   code=q['code'];lots=q['lots'];price=q['price'];side=q['direction'];off=q['offset']
   if not re.fullmatch(r'[a-zA-Z]{1,4}[0-9]{3,4}',code) or type(lots)!=int or lots<1 or type(price) not in (int,float) or not math.isfinite(price) or not 0<price<1e10 or side not in ('0','1') or off not in ('0','1','3','4'):raise ValueError('请核对限价、手数和交易所合约代码')
   matches=[r for r in self.query('instrument',InstrumentID=code) if r['InstrumentID']==code and r['ProductClass']=='1' and r['IsTrading']]
   if len(matches)!=1:raise ValueError('合约未交易或代码不正确，请核对大小写')
   spec=matches[0]
   if not spec['MinLimitOrderVolume']<=lots<=spec['MaxLimitOrderVolume'] or spec['PriceTick']<=0 or Decimal(str(price))%Decimal(str(spec['PriceTick'])):raise ValueError('价格或手数不符合合约规格')
   label=('买' if side=='0' else '卖')+{'0':'开仓','1':'平仓','3':'平今','4':'平昨'}[off]
   if preview:return dict(message=f'{code} {label} · 限价 {price} · {lots} 手')
   if not any(x['ConfirmDate']==self.day for x in self.query('settlement')):raise ValueError('请先在官方终端核对并确认当日结算单')
   self.ref+=1;self.seq+=1
   order=self.request('InputOrder',**ids,ExchangeID=spec['ExchangeID'],InstrumentID=code,OrderRef=str(self.ref),Direction=side,CombOffsetFlag=off,CombHedgeFlag='1',OrderPriceType='2',LimitPrice=float(price),VolumeTotalOriginal=lots,TimeCondition='3',VolumeCondition='1',MinVolume=1,ContingentCondition='1',ForceCloseReason='0',IsAutoSuspend=0,UserForceClose=0)
   result=self.api.ReqOrderInsert(order,self.seq)
  else:raise ValueError('操作无效')
  if result:raise ValueError('请求未被接受，请查询委托状态')
  if q['op']=='order':
   return dict(ticket=self.ticket(self.day,self.front_id,self.session_id,self.ref),message='委托请求已发送，尚未确认成交。请查询委托及成交回报。')
  return dict(message='请求已发送，尚未确认成交或撤单。请查询委托及成交回报。')
for kind,(name,_) in fields.items():setattr(Gateway,'OnRspQry'+name,Gateway.response)
if __name__=='__main__':
 out=os.fdopen(os.dup(1),'w');os.dup2(2,1)
 for line in sys.stdin:
  try:
   d=json.loads(line)
   if d['op']=='connect':g=Gateway(d)
   result=g.command(d)
  except ValueError as e:result={'error':str(e)}
  except Exception:result={'error':'柜台请求异常，请查询账户状态'}
  print(json.dumps(result,allow_nan=False),file=out,flush=True)
