"""Run with python tools/test_gradebook.py. No production connection or real student records."""
from pathlib import Path
import sqlite3
import tempfile
import unittest
from gradebook import ingest, report_key
from stage_grades import records

class Grades(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.csv=Path(self.temp.name)/'fake.csv'
        self.db=sqlite3.connect(':memory:',cached_statements=0)
        self.db.row_factory=sqlite3.Row
        self.addCleanup(self.db.close)
        self.db.executescript("""
          CREATE TABLE students(student_id TEXT,name TEXT);
          INSERT INTO students VALUES ('0000000001','가상학생'),('0000000002','예시학생');
          CREATE TABLE grades(section_id TEXT,student_id TEXT, attendance REAL, assignment REAL,
            final_exam REAL, verified_email TEXT UNIQUE,modified_utc TEXT);
          INSERT INTO grades(section_id,student_id) VALUES('X','0000000001'),('X','0000000002');
          CREATE TABLE grade_history(section_id TEXT,student_id TEXT, field TEXT,old_value TEXT,new_value TEXT);
          CREATE VIEW 성적대장 AS WITH RECURSIVE idx(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM idx WHERE n<65)
            SELECT 'X' AS 분반,n AS 순번,0 AS 출결점수,0 AS 과제점수,NULL AS 기말점수,NULL AS 확인된구글이메일 FROM idx;
        """)

    def send(self,body,replace=False):
        self.csv.write_text("분반,학번,이름,출결점수,과제점수,기말점수,확인된구글이메일\n"+body,encoding="utf-8-sig")
        return ingest(self.db,self.csv,replace)

    def test_append_and_zero(self):
        one='X,0000000001,가 상학생,,0,,\n'
        self.assertEqual(self.send(one),1)
        self.assertEqual(self.send(one),0)
        self.assertEqual(self.send('X,0000000001,가상학생,,,29,\n'),1)
        self.assertEqual(tuple(self.db.execute("SELECT attendance,assignment,final_exam FROM grades LIMIT 1").fetchone()),(None,0,29))
        with self.assertRaises(ValueError):self.send('X,0000000001,가상학생,,10,,\n')
        self.assertEqual(self.send('X,0000000001,가상학생,,10,,\n',True),1)

    def test_atomic(self):
        for bad in ['X,0000000002,오류,,,12,','X,0000000002,예시학생,,,31,',
                    'X,0000000002,예시학생,,21,,','X,0000000002,예시학생,51,,,',
                    'Y,0000000002,예시학생,,,15,','X,0000000001,가상학생,,0,,']:
            with self.assertRaises(ValueError):self.send('X,0000000001,가상학생,,3,,\n'+bad)
            self.assertEqual(self.db.execute('SELECT count(*) FROM grade_history').fetchone()[0],0)

    def test_pending_and_invalid(self):
        self.assertEqual(len(records(self.db)),65)
        self.db.execute("DROP VIEW 성적대장")
        self.db.execute("CREATE VIEW 성적대장 AS WITH RECURSIVE idx(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM idx WHERE n<65) SELECT 'X' AS 분반,n AS 순번,51 AS 출결점수,0 AS 과제점수,NULL AS 기말점수 FROM idx")
        with self.assertRaisesRegex(ValueError,'점수'):records(self.db)
    def test_key(self):
        self.assertEqual(report_key('test-only','0000000001','가 상학생'),'091f47ed79a46d3ca705806dbbf61548b84581c041f2c7ffd2c6fb813f5c40e5')

if __name__=="__main__": unittest.main()
