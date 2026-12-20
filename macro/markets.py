"""Qualified contracts with reported warehouse or complete top-20 member data."""
import datetime as dt
NAMES=dict(s.split(':') for s in """
A:豆一 AD:铸造铝合金 AL:铝 AO:氧化铝 AP:苹果 B:豆二 BB:胶合板 BC:国际铜 BR:丁二烯橡胶 BU:沥青 BZ:纯苯
C:玉米 CF:棉花 CJ:红枣 CS:玉米淀粉 CY:棉纱 EB:苯乙烯 EG:乙二醇 FB:纤维板 FG:玻璃 HC:热卷 I:铁矿石
IC:中证500 IF:沪深300 IH:上证50 IM:中证1000 J:焦炭 JD:鸡蛋 JM:焦煤 JR:粳稻 L:聚乙烯 LC:碳酸锂 LG:原木 LH:生猪 LI:氢氧化锂
LU:低硫燃油 M:豆粕 MA:甲醇 NI:镍 NR:20号胶 OI:菜油 OP:胶版印刷纸 P:棕榈油 PB:铅 PD:钯 PF:短纤 PG:液化石油气 PK:花生
PL:丙烯 PM:普麦 PP:聚丙烯 PR:瓶片 PS:多晶硅 PT:铂 PX:对二甲苯 RB:螺纹钢 RI:早籼稻 RM:菜粕 RR:粳米 RS:菜籽 RU:橡胶
SA:纯碱 SC:原油 SF:硅铁 SH:烧碱 SI:工业硅 SM:锰硅 SN:锡 SO:SO SP:纸浆 SR:白糖 SS:不锈钢 T:10年国债 TA:PTA TF:5年国债
TL:30年国债 TS:2年国债 UR:尿素 V:聚氯乙烯 WH:强麦 WR:线材 Y:豆油 ZC:动力煤 ZN:锌
""".split())
EXCLUDE={'stock':set('IC IF IH IM LI SO T TF TL TS'.split()),
         'rank':set('BB BC FB JR LG PD PT PM RI SC WH WR ZC'.split())}
def products(kind):
    return sorted(NAMES.keys()-EXCLUDE['stock' if kind=='stock' else 'rank'])

def collect(kind,since):
    import rqdatac as rq
    ps=products(kind)
    end=dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
    start=dt.date.fromisoformat(since)-dt.timedelta(days=15) if since else dt.date(2016,1,1)
    out={kind+'_'+p:[] for p in ps}
    while start<=end:
        last=min(end,start+dt.timedelta(days=180 if kind=='stock' else 89))
        if kind=='stock':
            df=rq.futures.get_warehouse_stocks(ps,start_date=start,end_date=last)
            if df is not None:
                for (d,p),x in df.on_warrant.dropna().items():
                    day=str(d).replace('-','')[:8]
                    out[kind+'_'+p].append((day[:4]+'-'+day[4:6]+'-'+day[6:],x))
        else:
            df=rq.futures.get_member_rank(ps,start_date=start,end_date=last,rank_by=kind)
            if df is not None:
                df=df[df['rank'].between(1,20)].dropna(subset=['volume'])
                g=df.groupby([df.index,'commodity_id'])
                total=g.volume.sum()
                for (d,p),x in total[(g.size()==20)&(g['rank'].nunique()==20)].items():
                    out[kind+'_'+p].append((str(d)[:10],x))
        start=last+dt.timedelta(days=1)
    return out
