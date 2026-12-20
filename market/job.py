import datetime,subprocess,sys,os
from pathlib import Path
base=Path(os.environ['CTA_MARKET_DIR'])
repair='repair' in sys.argv
if repair:(base/'repair.request').unlink(missing_ok=True)
def log(state):
 with (base/'jobs.log').open('a') as f:
  print(datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S'),'补录' if repair else '增量更新',state,file=f)
log('开始')
with (base/'last-job.log').open('w') as out:
 code=subprocess.call([sys.executable,'-Bu','market/update.py']+sys.argv[1:],stdout=out,stderr=subprocess.STDOUT)
log('失败，保留上一版' if code else '日线已发布，分钟更新失败' if 'minute update failed' in (base/'last-job.log').read_text() else '完成')
sys.exit(code)
