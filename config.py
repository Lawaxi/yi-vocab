# ====== 配置 ======
MYSQL = {
    "host": "127.0.0.1",
    "port": 3306,
    "user": "root",
    "password": "your_password",
    "database": "yi_vocab",      # 不存在时启动会自动创建
    "charset": "utf8mb4",
}

ADMIN_CODE = "change-me"          # 管理员码
UPLOAD_DIR = "uploads"            # 单词音频存放目录

FFMPEG = "ffmpeg"                 # ffmpeg 可执行文件（控制台能直接调用就不用改）

HOST = "127.0.0.1"               # 前面有 nginx 转发
PORT = 5031
