import hmac
import io
import json
import os
import re
import shutil
import subprocess
import time
import uuid
import zipfile
from functools import wraps

import pymysql
from flask import Flask, g, jsonify, render_template, request, send_file, send_from_directory

import config

app = Flask(__name__)
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024
TMP_DIR = os.path.join(config.UPLOAD_DIR, "tmp")          # 刚上传的原始音频
PENDING_DIR = os.path.join(config.UPLOAD_DIR, "pending")  # 已剪切、尚未随课程保存的 webm
for _d in (config.UPLOAD_DIR, TMP_DIR, PENDING_DIR):
    os.makedirs(_d, exist_ok=True)

ALLOWED_AUDIO = {".mp3", ".wav", ".m4a", ".ogg", ".opus", ".aac", ".webm", ".flac", ".mp4", ".amr", ".wma"}
WEBM_RE = re.compile(r"^[0-9a-f]{32}\.webm$")
TMP_RE = re.compile(r"^[0-9a-f]{32}\.[a-z0-9]{2,5}$")

SCHEMA = [
    """CREATE TABLE IF NOT EXISTS books (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(200) NOT NULL UNIQUE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4""",
    """CREATE TABLE IF NOT EXISTS courses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        book_id INT NULL,
        title VARCHAR(200) NOT NULL DEFAULT '',
        sort_weight INT NOT NULL DEFAULT 0,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4""",
    """CREATE TABLE IF NOT EXISTS words (
        id INT AUTO_INCREMENT PRIMARY KEY,
        yi VARCHAR(255) NOT NULL DEFAULT '',
        pronunciation VARCHAR(255) NOT NULL DEFAULT '',
        audio VARCHAR(255) NULL,
        hint VARCHAR(500) NOT NULL DEFAULT '',
        meaning VARCHAR(500) NOT NULL DEFAULT '',
        course_id INT NOT NULL,
        seq INT NOT NULL DEFAULT 0,
        KEY idx_course_seq (course_id, seq),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4""",
]


def init_db():
    cfg = dict(config.MYSQL)
    dbname = cfg.pop("database")
    conn = pymysql.connect(**cfg)
    with conn.cursor() as cur:
        cur.execute(f"CREATE DATABASE IF NOT EXISTS `{dbname}` DEFAULT CHARACTER SET utf8mb4")
        cur.execute(f"USE `{dbname}`")
        for s in SCHEMA:
            cur.execute(s)
    conn.commit()
    conn.close()


def get_db():
    if "db" not in g:
        g.db = pymysql.connect(**config.MYSQL, cursorclass=pymysql.cursors.DictCursor)
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def admin_required(f):
    @wraps(f)
    def wrapper(*a, **kw):
        code = request.headers.get("X-Admin-Code", "")
        if not hmac.compare_digest(code.encode(), config.ADMIN_CODE.encode()):
            return jsonify(error="管理员码错误"), 403
        return f(*a, **kw)
    return wrapper


def audio_url(name):
    return "audio/" + name if name else None   # 相对路径，便于 nginx 子路径转发


def rm_audio(name):
    if not name:
        return
    try:
        os.remove(os.path.join(config.UPLOAD_DIR, os.path.basename(name)))
    except OSError:
        pass


# ---------------- 页面 ----------------
@app.get("/")
def index():
    return render_template("index.html")


@app.get("/admin")
def admin_page():
    return render_template("admin.html")


@app.get("/audio/<path:name>")
def audio(name):
    return send_from_directory(config.UPLOAD_DIR, name)


# ---------------- 公共 API ----------------
@app.get("/api/courses")
def api_courses():
    with get_db().cursor() as cur:
        cur.execute(
            """SELECT c.id, c.title, c.sort_weight, b.name AS book,
                      (SELECT COUNT(*) FROM words w WHERE w.course_id = c.id) AS word_count
               FROM courses c LEFT JOIN books b ON b.id = c.book_id
               ORDER BY c.sort_weight DESC, c.id"""
        )
        rows = [r for r in cur.fetchall() if r["word_count"] > 0]
    return jsonify(rows)


@app.get("/api/words")
def api_words():
    try:
        ids = [int(x) for x in request.args.get("courses", "").split(",") if x.strip()]
    except ValueError:
        return jsonify(error="bad courses"), 400
    if not ids:
        return jsonify([])
    marks = ",".join(["%s"] * len(ids))
    with get_db().cursor() as cur:
        cur.execute(
            f"""SELECT w.yi, w.pronunciation AS pron, w.audio, w.hint, w.meaning,
                       w.course_id, w.seq
                FROM words w JOIN courses c ON c.id = w.course_id
                WHERE w.course_id IN ({marks})
                ORDER BY c.sort_weight DESC, c.id, w.seq""",
            ids,
        )
        rows = cur.fetchall()
    for r in rows:
        r["audio"] = audio_url(r["audio"])
    return jsonify(rows)


@app.get("/api/download")
def api_download():
    """把选中的课程打包成可离线使用的 zip：index.html + static/ + audio/，单词放在 static/data.json(.js)"""
    try:
        ids = [int(x) for x in request.args.get("courses", "").split(",") if x.strip()]
    except ValueError:
        return jsonify(error="bad courses"), 400
    ids = [i for i in ids if i > 0]
    if not ids:
        return jsonify(error="没有选择课程"), 400
    marks = ",".join(["%s"] * len(ids))
    with get_db().cursor() as cur:
        cur.execute(
            f"""SELECT c.id, c.title, c.sort_weight, b.name AS book
                FROM courses c LEFT JOIN books b ON b.id = c.book_id
                WHERE c.id IN ({marks}) ORDER BY c.sort_weight DESC, c.id""",
            ids,
        )
        cs = cur.fetchall()
        cur.execute(
            f"""SELECT w.course_id, w.seq, w.yi, w.pronunciation AS pron, w.audio, w.hint, w.meaning
                FROM words w JOIN courses c ON c.id = w.course_id
                WHERE w.course_id IN ({marks})
                ORDER BY c.sort_weight DESC, c.id, w.seq""",
            ids,
        )
        ws = cur.fetchall()
    counts, audios = {}, []
    for w in ws:
        counts[w["course_id"]] = counts.get(w["course_id"], 0) + 1
        if w["audio"]:
            audios.append(w["audio"])
        w["audio"] = audio_url(w["audio"])   # audio/xxx.webm，和在线时一致
    data = {
        "version": 1,
        "courses": [
            {"id": c["id"], "book": c["book"] or "", "title": c["title"],
             "sort_weight": c["sort_weight"], "word_count": counts[c["id"]]}
            for c in cs if counts.get(c["id"])
        ],
        "words": ws,
    }
    js = json.dumps(data, ensure_ascii=False, separators=(",", ":"))

    with open(os.path.join(app.root_path, "templates", "index.html"), encoding="utf-8") as f:
        html = f.read()
    tag = '<script src="static/quiz.js"></script>'
    # data.js 让 file:// 直接打开也能读到数据（浏览器不允许 file:// 下 fetch data.json）
    html = html.replace(tag, '<script src="static/data.js"></script>\n' + tag)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("index.html", html)
        root = app.static_folder
        for dp, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if d != "__pycache__"]
            for fn in files:
                if dp == root and fn in ("data.json", "data.js"):
                    continue   # 以刚生成的为准
                full = os.path.join(dp, fn)
                z.write(full, "static/" + os.path.relpath(full, root).replace(os.sep, "/"))
        z.writestr("static/data.json", js)
        z.writestr("static/data.js", "window.YI_DATA=" + js + ";\n")
        for name in sorted(set(audios)):
            p = os.path.join(config.UPLOAD_DIR, os.path.basename(name))
            if os.path.isfile(p):
                z.write(p, "audio/" + os.path.basename(name))
    buf.seek(0)
    return send_file(buf, mimetype="application/zip", as_attachment=True, download_name="yi-vocab.zip")


# ---------------- 管理 API ----------------
@app.get("/api/admin/check")
@admin_required
def admin_check():
    return jsonify(ok=True)


@app.get("/api/admin/books")
@admin_required
def admin_books():
    with get_db().cursor() as cur:
        cur.execute("SELECT id, name FROM books ORDER BY id")
        return jsonify(cur.fetchall())


@app.get("/api/admin/courses")
@admin_required
def admin_courses():
    with get_db().cursor() as cur:
        cur.execute(
            """SELECT c.id, c.book_id, b.name AS book, c.title, c.sort_weight,
                      (SELECT COUNT(*) FROM words w WHERE w.course_id = c.id) AS word_count
               FROM courses c LEFT JOIN books b ON b.id = c.book_id
               ORDER BY c.sort_weight DESC, c.id"""
        )
        return jsonify(cur.fetchall())


@app.get("/api/admin/course/<int:cid>")
@admin_required
def admin_course(cid):
    with get_db().cursor() as cur:
        cur.execute("SELECT id, book_id, title, sort_weight FROM courses WHERE id=%s", (cid,))
        c = cur.fetchone()
        if not c:
            return jsonify(error="课程不存在"), 404
        cur.execute(
            """SELECT id, yi, pronunciation AS pron, audio, hint, meaning
               FROM words WHERE course_id=%s ORDER BY seq""",
            (cid,),
        )
        words = cur.fetchall()
    for w in words:
        w["audio"] = audio_url(w["audio"])
    c["words"] = words
    return jsonify(c)


@app.post("/api/admin/course")
@admin_required
def admin_save_course():
    db = get_db()
    to_delete = []
    try:
        data = request.get_json(force=True)
        with db.cursor() as cur:
            book_id = data.get("book_id") or None
            new_book = (data.get("new_book") or "").strip()
            if new_book:
                cur.execute("SELECT id FROM books WHERE name=%s", (new_book,))
                r = cur.fetchone()
                if r:
                    book_id = r["id"]
                else:
                    cur.execute("INSERT INTO books(name) VALUES(%s)", (new_book,))
                    book_id = cur.lastrowid
            title = (data.get("title") or "").strip()
            try:
                weight = int(data.get("sort_weight") or 0)
            except ValueError:
                weight = 0

            cid = data.get("id")
            if cid:
                cur.execute(
                    "UPDATE courses SET book_id=%s, title=%s, sort_weight=%s WHERE id=%s",
                    (book_id, title, weight, cid),
                )
            else:
                cur.execute(
                    "INSERT INTO courses(book_id, title, sort_weight) VALUES(%s,%s,%s)",
                    (book_id, title, weight),
                )
                cid = cur.lastrowid

            cur.execute("SELECT id, audio FROM words WHERE course_id=%s", (cid,))
            existing = {r["id"]: r["audio"] for r in cur.fetchall()}
            keep = set()
            seq = 0
            for i, w in enumerate(data.get("words", [])):
                yi = (w.get("yi") or "").strip()
                pron = (w.get("pron") or "").strip()
                meaning = (w.get("meaning") or "").strip()
                hint = (w.get("hint") or "").strip()
                wid = w.get("id")
                if not (yi or pron or meaning):
                    continue
                seq += 1
                audio_name = existing.get(wid) if wid in existing else None
                if w.get("clear_audio") and audio_name:
                    to_delete.append(audio_name)
                    audio_name = None
                na = w.get("new_audio")
                if na:
                    src = os.path.join(PENDING_DIR, na)
                    if not WEBM_RE.match(na) or not os.path.isfile(src):
                        raise ValueError("音频已过期，请重新上传剪切")
                    os.replace(src, os.path.join(config.UPLOAD_DIR, na))
                    if audio_name:
                        to_delete.append(audio_name)
                    audio_name = na
                if wid in existing:
                    keep.add(wid)
                    cur.execute(
                        """UPDATE words SET yi=%s, pronunciation=%s, audio=%s, hint=%s,
                           meaning=%s, seq=%s WHERE id=%s""",
                        (yi, pron, audio_name, hint, meaning, seq, wid),
                    )
                else:
                    cur.execute(
                        """INSERT INTO words(yi, pronunciation, audio, hint, meaning, course_id, seq)
                           VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                        (yi, pron, audio_name, hint, meaning, cid, seq),
                    )
            for wid, name in existing.items():
                if wid not in keep:
                    cur.execute("DELETE FROM words WHERE id=%s", (wid,))
                    to_delete.append(name)
        db.commit()
    except Exception as e:  # noqa
        db.rollback()
        return jsonify(error=str(e)), 500
    for n in to_delete:
        rm_audio(n)
    return jsonify(ok=True, id=cid)


@app.delete("/api/admin/course/<int:cid>")
@admin_required
def admin_delete_course(cid):
    db = get_db()
    with db.cursor() as cur:
        cur.execute("SELECT audio FROM words WHERE course_id=%s", (cid,))
        names = [r["audio"] for r in cur.fetchall()]
        cur.execute("DELETE FROM courses WHERE id=%s", (cid,))
    db.commit()
    for n in names:
        rm_audio(n)
    return jsonify(ok=True)


# ---------------- 音频：上传 → 剪切(ffmpeg→webm) ----------------
def purge_old(folder, max_age=86400):
    now = time.time()
    for f in os.listdir(folder):
        p = os.path.join(folder, f)
        try:
            if os.path.isfile(p) and now - os.path.getmtime(p) > max_age:
                os.remove(p)
        except OSError:
            pass


@app.post("/api/admin/audio/upload")
@admin_required
def audio_upload():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify(error="没有文件"), 400
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in ALLOWED_AUDIO:
        return jsonify(error="不支持的音频格式：" + ext), 400
    purge_old(TMP_DIR)
    purge_old(PENDING_DIR)
    name = uuid.uuid4().hex + ext
    f.save(os.path.join(TMP_DIR, name))
    return jsonify(tmp=name)


@app.post("/api/admin/audio/cut")
@admin_required
def audio_cut():
    d = request.get_json(force=True)
    tmp = d.get("tmp", "")
    src = os.path.join(TMP_DIR, tmp)
    if not TMP_RE.match(tmp) or not os.path.isfile(src):
        return jsonify(error="原始音频已失效，请重新选择文件"), 404
    try:
        start = float(d.get("start"))
        end = float(d.get("end"))
    except (TypeError, ValueError):
        return jsonify(error="起止时间不对"), 400
    if start < 0 or end - start < 0.05:
        return jsonify(error="选段太短"), 400
    if not shutil.which(config.FFMPEG):
        return jsonify(error="服务器找不到 ffmpeg（检查 config.FFMPEG）"), 500
    out = uuid.uuid4().hex + ".webm"
    dst = os.path.join(PENDING_DIR, out)
    cmd = [config.FFMPEG, "-y", "-v", "error",
           "-ss", f"{start:.3f}", "-t", f"{end - start:.3f}", "-i", src,
           "-vn", "-ac", "1", "-c:a", "libopus", "-b:a", "48k", dst]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired:
        return jsonify(error="ffmpeg 超时"), 500
    if r.returncode != 0 or not os.path.isfile(dst):
        rm_file(dst)
        return jsonify(error="ffmpeg 失败：" + r.stderr[-300:]), 500
    return jsonify(name=out, url="audio/pending/" + out)


def rm_file(p):
    try:
        os.remove(p)
    except OSError:
        pass


@app.post("/api/admin/audio/discard")
@admin_required
def audio_discard():
    d = request.get_json(force=True, silent=True) or {}
    tmp = d.get("tmp", "")
    if TMP_RE.match(tmp):
        rm_file(os.path.join(TMP_DIR, tmp))
    for n in d.get("pending", []):
        if WEBM_RE.match(n):
            rm_file(os.path.join(PENDING_DIR, n))
    return jsonify(ok=True)


if __name__ == "__main__":
    init_db()
    app.run(host=config.HOST, port=config.PORT, debug=False)
else:
    init_db()
