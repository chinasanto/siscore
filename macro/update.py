"""Run from the project root with python -m macro.update [job ...]."""
import concurrent.futures as cf,fcntl,os,sqlite3,sys
from pathlib import Path
from . import store
from .sources import JOBS,CATALOG,market_series

def main(args):
    os.umask(0o077)
    store.ROOT.mkdir(parents=True,exist_ok=True)
    lock=(store.ROOT/'update.lock').open('a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    db=sqlite3.connect(store.DB,timeout=30)
    store.initialize(db)
    key=Path(os.getenv('CTA_MARKET_DIR',str(store.ROOT)))/'rq.key'
    rice={m['job'] for m in CATALOG.values() if market_series(m['key'])}
    jobs=args or [j for j in JOBS if j not in rice or key.exists()]
    if set(jobs)-JOBS.keys():raise SystemExit("unknown source")
    latest=dict(db.execute('select series,max(period) from observations group by series'))
    since={}
    for j in jobs:
        days=[latest.get(k) for k,m in CATALOG.items() if m['job']==j]
        since[j]=min(days) if all(days) and not os.getenv('CTA_MACRO_BACKFILL') else None
    failures=[]
    def commit(j,call):
        try:
            data=call()
            n=store.save(db,j,data,store.now(),check_age=True)
            print(j,'ok',n,flush=True)
        except Exception as e:
            reason=type(e).__name__
            if isinstance(e,ValueError) and str(e) in ('schema','rollback','invalid','duplicate','gap','stale'):reason=str(e)
            with db:db.execute('insert into updates(job,checked,ok,added,message) values(?,?,0,0,?)',(j,store.now(),reason))
            failures.append(j)
            print(j,'failed',reason,flush=True)
    with cf.ThreadPoolExecutor(4) as pool:
        pending={pool.submit(JOBS[j],since[j]):j for j in jobs if j not in rice}
        for f in cf.as_completed(pending):commit(pending[f],f.result)
    if rice.intersection(jobs):
        ready=False
        def get(j):
            nonlocal ready
            if not ready:
                import rqdatac as rq
                rq.init('license',key.read_text().strip())
                ready=True
            return JOBS[j](since[j])
        for j in jobs:
            if j in rice:commit(j,lambda:get(j))
    db.close()
    if not args:
        from .factors import build
        build()
    return int(bool(failures))
if __name__=='__main__':sys.exit(main(sys.argv[1:]))
