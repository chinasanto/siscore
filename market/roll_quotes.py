"""Create a sparse map of the old contract's open on each switch date."""
import json,sqlite3,sys
from pathlib import Path
def build(out,dest):
    db=sqlite3.connect((out/'期货日线.sqlite').resolve().as_uri()+'?mode=ro',uri=True)
    prices={};locked={}
    for record in json.loads((out/'研究主力序列.json').read_text()).values():
        series=record['rows']
        for prev,now in zip(series,series[1:]):
            if prev[1]==now[1]:continue
            row=db.execute('select open from bars where contract=? and day=? and volume>0 and low>0 and high>low and close between low and high and open between low and high',(prev[1],now[0])).fetchone()
            key=prev[1]+'/'+now[0]
            if row:prices[key]=row[0]
            else:
                one=db.execute('select open from bars where contract=? and day=? and volume>0 and high=low and low=open and close=open',(prev[1],now[0])).fetchone()
                if one:locked[key]=one[0]
    db.close()
    tmp=dest.with_suffix('.tmp')
    tmp.write_text('globalThis.ctaRollOpens='+json.dumps(prices,separators=(',',':'),allow_nan=False)+';\nglobalThis.ctaLockedRollOpens='+json.dumps(locked,separators=(',',':'),allow_nan=False)+';\n')
    tmp.replace(dest)
if __name__=='__main__':
    base=Path(__file__).resolve().parents[1]
    build(Path(sys.argv[1]) if len(sys.argv)>1 else base/'outputs',Path(sys.argv[2]) if len(sys.argv)>2 else base/'web/roll-prices.js')
