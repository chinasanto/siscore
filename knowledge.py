"""Append-only research evidence and notes. Keys make repeated submissions idempotent."""
import json
import sqlite3
from pathlib import Path
from contextlib import closing
from uuid import UUID

DATABASE=Path(__file__).resolve().parent/'归因知识库.sqlite'

def notes(record=None, *, summary=False, note_id=None, read_back=True, database=DATABASE):
    with closing(sqlite3.connect(database,timeout=8)) as db,db:
        db.execute('CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, created TEXT DEFAULT CURRENT_TIMESTAMP, payload TEXT NOT NULL)')
        if record is not None:
            key=str(UUID(record['id']))
            if not record['title'].strip() or len(record['title'])>120:
                raise ValueError('title')
            payload=json.dumps(record,ensure_ascii=False,allow_nan=False)
            db.execute('INSERT OR IGNORE INTO notes(id,payload) VALUES (?,?)',(key,payload))
            if db.execute('select payload from notes where id=?',(key,)).fetchone()[0]!=payload:
                raise ValueError('conflict')
        if not read_back:return
        if note_id is not None:
            row=db.execute('SELECT payload,created FROM notes WHERE id=?',(note_id,)).fetchone()
            return dict(json.loads(row[0]),created=row[1]) if row else None
        if summary:
            query="""SELECT json_remove(payload,'$.facts.samples','$.facts.ruleStudy','$.facts.ruleStudyAblation','$.facts.attribution','$.facts.results','$.facts.config'),created FROM notes ORDER BY rowid DESC"""
            return [dict(json.loads(data),created=stamp,summaryOnly=True) for data,stamp in db.execute(query)]
        return [dict(json.loads(data),created=stamp) for stamp,data in db.execute('SELECT created,payload FROM notes ORDER BY rowid DESC')]
