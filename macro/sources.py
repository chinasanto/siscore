"""One job per upstream response. Each returns series -> period/value pairs."""
import csv, datetime as dt, io, json, subprocess
import time
from urllib.parse import urlencode

CATALOG={}
JOBS={}
# Permissions and update behavior are independent of translated display labels.
PUBLIC_SERIES=frozenset('DFII10 T10YIE DTWEXBGS DEXCHUS DGS10 DFF WCESTUS1 WRESTUS1 WPULEUS3'.split())
def market_series(key):
    return key.startswith(('stock_','long_','short_'))

def register(job,source,freq,fields,reader):
    for key,name,unit in fields:
        CATALOG[key]=dict(key=key,name=name,unit=unit,job=job,source=source,freq=freq)
    JOBS[job]=reader

def download(url):
    return subprocess.check_output(['curl','--proto','=https','--proto-redir','=https','-fsSL',
        '--retry','1','--connect-timeout','7','--max-time','30','--max-filesize','12000000',url],
        stderr=subprocess.DEVNULL,timeout=70)

def fred(key):
    rows=csv.reader(io.StringIO(download('https://fred.stlouisfed.org/graph/fredgraph.csv?id='+key).decode('utf-8-sig')))
    if next(rows)!=['observation_date',key]:raise ValueError('schema')
    return {key:[(d,v) for d,v in rows if v not in ('','.')]}

for key,name,unit in [('DFII10','美国 10 年实际利率','%'),('T10YIE','美国 10 年盈亏平衡通胀率','%'),
        ('DTWEXBGS','广义美元指数','点'),('DEXCHUS','美元兑人民币 · 纽约午盘','元'),
        ('DGS10','美国 10 年国债收益率','%'),('DFF','美国有效联邦基金利率','%')]:
    register(key,{'DFII10':'美国实际利率','T10YIE':'美国通胀预期','DTWEXBGS':'美元指数','DEXCHUS':'人民币汇率','DGS10':'美国国债收益率','DFF':'美国政策利率'}[key],'日',[(key,name,unit)],lambda since,k=key:fred(k))

def china(report,fields):
    url='https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_'+report+'&columns=ALL&pageSize=500&sortColumns=REPORT_DATE&sortTypes=-1'
    result=json.loads(download(url))['result']
    if result['pages']!=1:raise ValueError('pagination')
    return {key:[(r['REPORT_DATE'][:10],r[field]) for r in result['data'] if r[field] is not None]
            for key,name,unit,field in fields}

for report,fields in {
 'PMI':[('PMI_M','制造业 PMI','点','MAKE_INDEX'),('PMI_N','非制造业商务活动指数','点','NMAKE_INDEX')],
 'CPI':[('CPI_Y','居民消费价格同比','%','NATIONAL_SAME')],
 'PPI':[('PPI_Y','工业生产者出厂价格同比','%','BASE_SAME')],
 'INDUS_GROW':[('IND_Y','规模以上工业增加值同比','%','BASE_SAME')],
 'GDP':[('GDP_Y','国内生产总值累计同比','%','SUM_SAME')],
 'CURRENCY_SUPPLY':[('M2_Y','M2 同比','%','BASIC_CURRENCY_SAME'),('M1_Y','M1 同比','%','CURRENCY_SAME'),
    ('M0_Y','M0 同比','%','FREE_CASH_SAME'),('M2','广义货币 M2','亿元','BASIC_CURRENCY'),('M1','狭义货币 M1','亿元','CURRENCY'),('M0','流通中货币 M0','亿元','FREE_CASH')]
}.items():
    register(report,{'PMI':'采购经理指数','CPI':'居民消费价格','PPI':'工业生产者价格','INDUS_GROW':'工业增加值','GDP':'国内生产总值','CURRENCY_SUPPLY':'货币供应量'}[report],'季' if report=='GDP' else '月',[f[:3] for f in fields],lambda since,r=report,f=fields:china(r,f))

def shibor(since):
    url='https://www.chinamoney.com.cn/ags/ms/cm-u-bk-shibor/ShiborHis?lang=CN&pageSize='
    rows=json.loads(download(url+'20'))['records']
    if not rows:raise ValueError('gap')
    last=max(r['showDateCN'] for r in rows)
    if not since or min(r['showDateCN'] for r in rows)>since:
        start=since or '2016-01-01'
        for year in range(int(start[:4]),int(last[:4])+1):
            base=url+'50&'+urlencode(dict(startDate=max(start,f'{year}-01-01'),endDate=min(last,f'{year}-12-31')))
            page=1
            history=[]
            while True:
                time.sleep(1)
                batch=json.loads(download(base+'&pageNum='+str(page)))
                history.extend(batch['records'])
                total=int(batch['data']['totalCount'])
                if len(history)>=total:break
                if not batch['records'] or page>=10:raise ValueError('gap')
                page+=1
            if len({r['showDateCN'] for r in history})!=total:raise ValueError('gap')
            rows.extend(history)
    return {'SHIBOR_'+k:[(r['showDateCN'],r[k]) for r in rows if r[k] not in ('',None,'---')] for k in TENORS}
TENORS=['ON','1W','1M','3M','1Y']
register('shibor','银行间拆借利率','日',[('SHIBOR_'+k,'Shibor '+('隔夜' if k=='ON' else k),'%') for k in TENORS],shibor)

def eia(key,match):
    import xlrd
    book=xlrd.open_workbook(file_contents=download('https://www.eia.gov/dnav/pet/hist_xls/'+key+'w.xls'))
    sheet=book.sheet_by_index(1)
    unit='(Percent)' if key=='WPULEUS3' else 'Thousand Barrels'
    if match not in sheet.cell_value(2,1) or unit not in sheet.cell_value(2,1):raise ValueError('schema')
    return {key:[(xlrd.xldate_as_datetime(sheet.cell_value(i,0),book.datemode).date().isoformat(),sheet.cell_value(i,1))
                 for i in range(3,sheet.nrows) if sheet.cell_type(i,1)==xlrd.XL_CELL_NUMBER]}
for key,name,match in [('WCESTUS1','美国商业原油库存（不含战略储备）','excluding SPR'),('WRESTUS1','美国残余燃料油库存','Residual Fuel Oil')]:
    register(key,'原油库存' if key=='WCESTUS1' else '燃料油库存','周',[(key,name,'千桶')],lambda since,k=key,m=match:eia(k,m))

def gold(since):
    import openpyxl
    raw=download('https://api.spdrgoldshares.com/api/v1/historical-archive?product=gld&exchange=NYSE&lang=en')
    book=openpyxl.load_workbook(io.BytesIO(raw),read_only=True,data_only=True)
    try:
        rows=iter(book['US GLD Historical Archive'].values)
        header=next(rows)
        i=header.index('Tonnes of Gold')
        return {'GLD':[(dt.datetime.strptime(r[0],'%d-%b-%Y').date().isoformat(),r[i]) for r in rows if r[0] and isinstance(r[i],(int,float))]}
    finally:book.close()
register('gold','黄金 ETF 持仓','日',[('GLD','黄金 ETF 持仓量（GLD）','吨')],gold)

PRODUCTS={'AU':'黄金','AG':'白银','CU':'铜','FU':'燃油'}
def rice(job,since):
    import rqdatac as rq
    end=dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
    start=dt.date.fromisoformat(since)-dt.timedelta(days=15) if since else dt.date(2016,1,1)
    result={job+'_'+p:[] for p in PRODUCTS}
    while start<=end:
        until=min(end,dt.date(start.year,12,31))
        if job=='stock':
            t=rq.futures.get_warehouse_stocks(list(PRODUCTS),start_date=start,end_date=until)
            if t is not None:
                for (d,p),v in t.on_warrant.dropna().items():
                    result[job+'_'+p].append((dt.datetime.strptime(str(d)[:10].replace('-',''),'%Y%m%d').date().isoformat(),v))
        else:
            t=rq.futures.get_member_rank(list(PRODUCTS),start_date=start,end_date=until,rank_by=job)
            if t is not None:
                t=t[t['rank']<=20]
                for (day,p),g in t.groupby([t.index,'commodity_id']):
                    if g['rank'].nunique()==len(g)==20 and g.volume.notna().all():
                        result[job+'_'+p].append((str(day)[:10],g.volume.sum()))
        start=until+dt.timedelta(days=1)
    return result
for job,label in [('stock','注册仓单'),('long','前20会员多头持仓'),('short','前20会员空头持仓')]:
    register(job,'行情数据','日',[(job+'_'+p,n+' · '+label,'交易所原单位' if job=='stock' else '手') for p,n in PRODUCTS.items()],lambda since,j=job:rice(j,since))

from .markets import NAMES,products,collect
for kind,label in [('stock','注册仓单'),('long','前20会员多头持仓'),('short','前20会员空头持仓')]:
    register('all_'+kind,'行情数据','日',[(kind+'_'+p,NAMES[p]+' · '+label,'交易所原单位' if kind=='stock' else '手') for p in products(kind)],lambda since,k=kind:collect(k,since))

from .extra import register_extra
register_extra(register,download,china,eia)
