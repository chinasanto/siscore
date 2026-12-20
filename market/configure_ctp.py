import getpass,json,re,os
from pathlib import Path
os.umask(0o077)
base=Path('/var/lib/siscore/market')
front=input('行情前置 tcp://地址:端口 ').strip()
if not re.fullmatch(r'tcp://[a-zA-Z0-9.-]+:[0-9]{1,5}',front):raise SystemExit('地址无效')
if input('已取得网站公开分发行情授权？输入 YES 确认 ')!='YES':raise SystemExit('未启用公开行情')
cfg=dict(front=front,broker=input('BrokerID ').strip(),user=getpass.getpass('行情账号 '),password=getpass.getpass('行情密码 '),public=True)
if not all(cfg.values()):raise SystemExit('缺少配置')
tmp=base/'ctp.next'
tmp.write_text(json.dumps(cfg));tmp.replace(base/'ctp.json')
