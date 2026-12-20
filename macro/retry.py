"""Retry only a missing same-session publication, never fabricate past captures."""
import datetime as dt
import json
from . import factors as f

def pending(now, market, out):
    if not dt.time(19,30)<=now.time()<dt.time(21):return False
    day=now.date().isoformat()
    if json.loads((market/'current'/'status.json').read_text())['day']!=day:return False
    ready=out/'current'/'ready'
    return not (ready.is_file() and ready.read_text().strip()==day and (out/'archive'/(day+'.gz')).is_file())

if __name__=='__main__':
    if pending(dt.datetime.now(f.TZ),f.MARKET,f.OUT):f.build()
