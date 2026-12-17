"""Offline grade summary. Publishing happens in the authenticated instructor portal."""
import argparse
import math
from gradebook import EXPECTED, connect, require

def records(db):
    rows=db.execute("SELECT * FROM 성적대장 ORDER BY 분반,순번").fetchall()
    require(len(rows)==sum(EXPECTED.values()),'성적대장 인원 확인 필요')
    for r in rows:
        scores=[r[k] for k in ('출결점수','과제점수','기말점수')]
        require(scores[0] is not None and all(n is None or (math.isfinite(n) and 0<=n<=m)
                for n,m in zip(scores,[50,20,30])),'점수 범위 오류')
    return rows

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("database")
    db=connect(p.parse_args().database,True)
    try:
        rows=records(db)
        print("전체",len(rows),"미제출",sum(r["과제상태"]=="미제출" for r in rows),
              "미응시",sum(r["기말점수"] is None for r in rows))
    finally:
        db.close()
