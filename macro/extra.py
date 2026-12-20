"""Adapters for regularly published reports. Dates represent observation periods."""
import datetime as dt
import io,json,re,sqlite3,os,time,subprocess
from pathlib import Path

def today():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()

def spreadsheet(raw):
    import openpyxl
    book=openpyxl.load_workbook(io.BytesIO(raw),read_only=True,data_only=True)
    try:return list(book.active.values)
    finally:book.close()

def month(value):
    text=format(value,'.2f') if isinstance(value,(int,float)) else str(value).strip()
    match=re.fullmatch(r'(20\d\d)[./年-](\d{1,2})月?',text)
    if match:return dt.date(int(match[1]),int(match[2]),1).isoformat()

def financing(fetch):
    base='https://www.pbc.gov.cn'
    root=fetch(base+'/diaochatongjisi/116219/116319/index.html').decode()
    links=re.findall(r"""href=['"](/diaochatongjisi/116219/116319/[^'"]+)['"][^>]*>社会融资规模</a>""",root)
    for link in links[:2]:
        html=fetch(base+link).decode()
        paths=re.findall(r'社会融资规模增量统计表\s*<br>\s*Aggregate Financing to the Real Economy \(Flow\).{0,700}?href="(/diaochatongjisi/attachDir/[\d/]+\.xlsx)"',html,re.S)
        if not paths:continue
        rows=spreadsheet(fetch(base+paths[0]))
        if '亿元人民币' not in str(rows[:5]) or '社会融资规模增量' not in str(rows[:11]):raise ValueError('schema')
        data=[(month(r[0]),r[1]) for r in rows if len(r)>1 and month(r[0]) and isinstance(r[1],(int,float))]
        if data:return {'CN_TSF':data}
    raise ValueError('schema')

def reserves(fetch):
    base='https://www.safe.gov.cn'
    html=fetch(base+'/safe/whcb/index.html').decode()
    links=re.findall(r'href="(/safe/[\d/]+\.html)" title="官方储备资产（(\d{4})年）"',html)
    for link,year in links[:2]:
        page=fetch(base+link).decode()
        files=re.findall(r'href="(/safe/file/file/\d+/[\da-f]+\.xlsx)"',page)
        if not files:continue
        rows=spreadsheet(fetch(base+files[0]))
        header=next(r for r in rows if any(month(x) for x in r))
        out=[]
        for r in rows:
            for col,v in enumerate(r):
                match=re.fullmatch(r'([0-9,.]+)万盎司',str(v).strip())
                if match and month(header[col]):out.append((month(header[col]),float(match[1].replace(',',''))))
        if out:return {'GOLD_OZ_CN':out}
    raise ValueError('schema')

METALS={'Cu':('铜','Copper'),'Al':('铝','Aluminium'),'Zn':('锌','Zinc'),'Pb':('铅','Lead'),'Ni':('镍','Nickel'),'Sn':('锡','Tin')}
def london(fetch,symbol,since):
    base='https://www.westmetall.com/en/markdaten.php?action=table&field=LME_'+symbol+'_cash'
    result=[]
    for year in range(today().year,int(since[:4]) - 1 if since else today().year-1,-1):
        html=fetch(base+('&year='+str(year) if year!=today().year else '')).decode('latin1')
        if 'LME '+METALS[symbol][1]+' stock</th>' not in html:raise ValueError('schema')
        for tr in re.findall(r'<tr[^>]*>(.*?)</tr>',html,re.S):
            cells=re.findall(r'<td[^>]*>\s*([^<]+?)\s*</td>',tr)
            if len(cells)==4 and re.fullmatch('[0-9,]+',cells[-1]):
                day=dt.datetime.strptime(cells[0],'%d. %B %Y').date()
                result.append((day.isoformat(),int(cells[-1].replace(',',''))))
    return {'LME_'+symbol.upper():result}

def weekly_rows(raw,day):
    html=raw.decode()
    if day not in html or '本周库存' not in html:raise ValueError('schema')
    result={}
    code=None
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>',html,re.S):
        text=' '.join(re.sub('<[^>]+>',' ',tr).split())
        if '单位：' in text:
            code=next((s for s,(n,_) in METALS.items() if text==n+' 单位：吨'),None)
        elif code and text.startswith('总计 '):
            nums=list(map(int,text.replace(',','').split()[1:]))
            if len(nums)!=9 or nums[2]-nums[0]!=nums[4] or not 0<=nums[3]<=nums[2]:raise ValueError('schema')
            result['SHFE_'+code.upper()]=nums[2]
            code=None
    if len(result)!=len(METALS):raise ValueError('schema')
    return result

def shfe(fetch,since):
    path=Path(os.environ['CTA_MARKET_DIR'])/'daily.sqlite' if 'CTA_MARKET_DIR' in os.environ else Path(__file__).resolve().parents[1]/'outputs/期货日线.sqlite'
    db=sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)
    start=dt.date.fromisoformat(since)-dt.timedelta(days=8) if since else today()-dt.timedelta(days=100)
    weeks={}
    try:
        for d, in db.execute('select day from calendar where day>=? and day<=? order by day',(start.isoformat(),today().isoformat())):
            date=dt.date.fromisoformat(d)
            if date+dt.timedelta(days=4-date.weekday())<=today():weeks[date.isocalendar()[:2]]=d
    finally:db.close()
    result={'SHFE_'+s.upper():[] for s in METALS}
    for day in weeks.values():
        url='https://www.shfe.com.cn/data/tradedata/future/stockdata/weeklystock_'+day.replace('-','')+'/ZH/all.html'
        try:values=weekly_rows(fetch(url),day)
        except subprocess.CalledProcessError as e:
            if e.returncode==22 and day==today().isoformat():continue
            raise
        for k,v in values.items():result[k].append((day,v))
        time.sleep(.3)
    return result

def register_extra(register,fetch,china,eia):
    register('CN_RRR','存款准备金率','月',[('CN_RRR','大型银行人民币存款准备金率','%')],lambda since:reserve_ratio(fetch))
    register('CN_TSF','社会融资','月',[('CN_TSF','社会融资规模增量','亿元')],lambda since:financing(fetch))
    register('GOLD_OZ_CN','黄金储备','月',[('GOLD_OZ_CN','中国官方黄金储备量','万盎司')],lambda since:reserves(fetch))
    register('WPULEUS3','炼厂产能利用率','周',[('WPULEUS3','美国炼厂产能利用率','%')],lambda since:eia('WPULEUS3','Utilization of Refinery Operable Capacity'))
    fields=[('IMPORT','中国进口金额','千美元','IMPORT_BASE'),('EXPORT','中国出口金额','千美元','EXIT_BASE'),('IMPORT_Y','进口同比','%','IMPORT_BASE_SAME'),('EXPORT_Y','出口同比','%','EXIT_BASE_SAME')]
    register('CUSTOMS','进出口贸易','月',[f[:3] for f in fields],lambda since:china('CUSTOMS',fields))
    for s,(n,_) in METALS.items():
        key='LME_'+s.upper()
        register(key,'伦敦金属库存','日',[(key,'伦敦'+n+'库存','吨')],lambda since,k=s:london(fetch,k,since))
    register('SHFE','上海金属库存','周',[('SHFE_'+s.upper(),'上海'+n+'库存','吨') for s,(n,_) in METALS.items()],lambda since:shfe(fetch,since))

def reserve_ratio(fetch):
    html=fetch('https://tradingeconomics.com/china/cash-reserve-ratio').decode('utf-8')
    for row in re.findall(r'<tr[^>]*>(.*?)</tr>',html,re.S):
        cells=[' '.join(re.sub('<[^>]*>',' ',v).split()) for v in re.findall('<td[^>]*>(.*?)</td>',row,re.S)]
        if len(cells)==5 and cells[0]=='Reserve Requirement Ratio for Large Banks' and cells[3]=='percent':
            value=float(cells[1])
            if not 0<value<100:raise ValueError('invalid')
            return {'CN_RRR':[(dt.datetime.strptime(cells[4],'%b %Y').date().isoformat(),value)]}
    raise ValueError('schema')
