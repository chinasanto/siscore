"""Publish exact changes against the previous generation; keep the full file as fallback."""
import gzip,json
from pathlib import Path

def delta(old,new):
 if old==new:return None
 if isinstance(old,dict) and isinstance(new,dict):
  return ['map',list(old.keys()-new.keys()),{k:d for k,v in new.items() if (d:=delta(old.get(k),v) if k in old else ['set',v]) is not None}]
 if isinstance(old,list) and isinstance(new,list):
  # Preserve every unchanged run, including corrections to earlier sessions.
  edits=[];start=None
  for i in range(min(len(old),len(new))):
   if old[i]!=new[i]:
    if start is None:start=i
   elif start is not None:
    edits.append([start,new[start:i]]);start=None
  start=min(len(old),len(new)) if start is None else start
  if start<len(new):edits.append([start,new[start:]])
  return ['list',len(new),edits]
 return ['set',new]

def publish_delta(stage,name,value,packed):
 old=stage.parent/'current'/(name+'.json.gz')
 if not old.is_file():return
 with gzip.open(old,'rt') as f:prior=json.load(f)
 packed(stage,'delta-'+name,{'from':old.parent.resolve().name[1:],'change':delta(prior,value)})
