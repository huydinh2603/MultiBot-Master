#!/data/data/com.termux/files/usr/bin/bash
set -e

main() {
  REPO_URL="https://github.com/huydinh2603/MultiBot-Master.git"
  PREFIX_USR="${PREFIX:-/data/data/com.termux/files/usr}"
  DEBIAN_MARKER_NEW="$PREFIX_USR/var/lib/proot-distro/containers/debian/rootfs"
  DEBIAN_MARKER_OLD="$PREFIX_USR/var/lib/proot-distro/installed-rootfs/debian"

  echo "====================================================================="
  echo "  MULTIBOT-MASTER — TRÌNH TRIỂN KHAI TỰ ĐỘNG TRÊN TERMUX (ANDROID)"
  echo "  (Chạy toàn bộ 5 Bot qua Debian proot-distro — Miễn nhiễm 429 IP)"
  echo "====================================================================="
  echo ""

  # Kiểm tra đang chạy trên Termux hay bên trong proot Debian
  if [ ! -d "/data/data/com.termux/files/usr" ] || ! command -v pkg >/dev/null 2>&1; then
    echo "❌ Script này cần được chạy trực tiếp ngoài màn hình Termux (không chạy bên trong proot)."
    exit 1
  fi

  echo "[1/6] Bật chống ngủ màn hình (termux-wake-lock) & cài gói nền tảng..."
  if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock || true
  fi

  pkg update -y < /dev/null
  pkg install -y proot-distro git curl procps < /dev/null

  # Giải phóng cổng 3000 nếu trước đó có Widget chạy lẻ ngoài Termux
  pkill -f "bots/widget" >/dev/null 2>&1 || true

  echo ""
  echo "[2/6] Kiểm tra và cài đặt Debian Linux (proot-distro)..."
  if [ ! -d "$DEBIAN_MARKER_NEW" ] && [ ! -d "$DEBIAN_MARKER_OLD" ]; then
    proot-distro install debian < /dev/null
  else
    echo "  -> Đã có sẵn Debian rootfs, bỏ qua bước tải mới."
  fi

  echo ""
  echo "[3/6] Cài đặt Python, FFmpeg, Node.js 20, PM2 & mã nguồn bên trong Debian..."
  SETUP_INNER="$HOME/.multibot_debian_setup.sh"
  cat > "$SETUP_INNER" <<'EOF_DEBIAN'
#!/bin/bash
set -e
export HOME=/root
export DEBIAN_FRONTEND=noninteractive
export PATH="/opt/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
hash -r

echo "  -> [3.1] Cài đặt gói hệ thống Debian (Python, FFmpeg, Build tools)..."
apt-get update
apt-get install -y --no-install-recommends \
  -o Dpkg::Options::="--force-confdef" \
  -o Dpkg::Options::="--force-confold" \
  python3 \
  python3-pip \
  python3-venv \
  python3-dev \
  python3-setuptools \
  ffmpeg \
  libffi-dev \
  libnacl-dev \
  libsodium-dev \
  build-essential \
  pkg-config \
  sqlite3 \
  libsqlite3-dev \
  git \
  curl \
  ca-certificates \
  gnupg

# Đảm bảo Node.js >= 20 LTS bản Debian Linux (tránh nhầm Node Android của Termux)
NEED_NODE20=1
if [ -x /usr/bin/node ]; then
  NODE_MAJOR=$(/usr/bin/node -v | sed 's/^v//' | cut -d. -f1)
  if [ "${NODE_MAJOR:-0}" -ge 20 ]; then
    NEED_NODE20=0
  fi
fi

if [ "$NEED_NODE20" -eq 1 ]; then
  echo "  -> [3.2] Đang cài đặt Node.js 20 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
hash -r

if [ ! -x /usr/bin/pm2 ] && [ ! -x /usr/local/bin/pm2 ]; then
  echo "  -> [3.3] Cài đặt PM2..."
  npm install -g pm2
fi
hash -r

echo "  -> [3.4] Đồng bộ mã nguồn MultiBot-Master..."
if [ -d "/root/MultiBot-Master/.git" ]; then
  cd /root/MultiBot-Master
  git fetch origin
  git checkout main || true
  git pull --autostash --ff-only origin main || echo "  -> Cảnh báo: không thể fast-forward git, giữ nguyên bản cục bộ."
else
  git clone https://github.com/huydinh2603/MultiBot-Master.git /root/MultiBot-Master
  cd /root/MultiBot-Master
fi

# Di chuyển dữ liệu Widget cũ từ Termux (nếu đã cấu hình trước đó)
if [ -d "/termux_home/MultiBot-Master/bots/widget" ]; then
  echo "  -> Đang sao lưu token/cấu hình Widget cũ từ Termux sang Debian..."
  IS_FIRST_MIGRATE=0
  if [ ! -f "/root/MultiBot-Master/bots/widget/widget-token.json" ] && [ -f "/termux_home/MultiBot-Master/bots/widget/widget-token.json" ]; then
    IS_FIRST_MIGRATE=1
  fi
  for f in widget-token.json widget-presets.json; do
    if [ -f "/termux_home/MultiBot-Master/bots/widget/$f" ] && [ ! -f "/root/MultiBot-Master/bots/widget/$f" ]; then
      cp "/termux_home/MultiBot-Master/bots/widget/$f" "/root/MultiBot-Master/bots/widget/$f"
    fi
  done
  if [ "$IS_FIRST_MIGRATE" -eq 1 ] && [ -f "/termux_home/MultiBot-Master/bots/widget/widget-config.json" ]; then
    cp "/termux_home/MultiBot-Master/bots/widget/widget-config.json" "/root/MultiBot-Master/bots/widget/widget-config.json"
  fi
  if [ -f "/termux_home/MultiBot-Master/.env" ] && [ ! -f "/root/MultiBot-Master/.env" ]; then
    cp "/termux_home/MultiBot-Master/.env" "/root/MultiBot-Master/.env"
  fi
fi

echo "  -> [3.5] Cài đặt thư viện Python (/opt/venv)..."
if [ ! -d "/opt/venv" ]; then
  python3 -m venv /opt/venv
fi
/opt/venv/bin/pip install --no-cache-dir --upgrade pip setuptools wheel
/opt/venv/bin/pip install --no-cache-dir -r /root/MultiBot-Master/requirements.txt

echo "  -> [3.6] Cài đặt thư viện Node.js cho Hub, Sheriff & Widget..."
cd /root/MultiBot-Master
npm install --omit=dev
cd /root/MultiBot-Master/bots/sheriff && npm install --omit=dev
cd /root/MultiBot-Master/bots/widget && npm install --omit=dev

echo "  -> Cài đặt thư viện trong Debian hoàn tất!"
EOF_DEBIAN

  proot-distro login debian --bind "$HOME:/termux_home" -- bash /termux_home/.multibot_debian_setup.sh < /dev/null
  rm -f "$SETUP_INNER"

  echo ""
  echo "[4/6] Kiểm tra & Cấu hình file .env (Token các Bot)..."
  HAS_TOKENS=$(proot-distro login debian -- bash -c '
    if [ -f /root/MultiBot-Master/.env ] && grep -qE "^(TOKEN_(AUTORES|VOICEGUARD|MODERATOR|SHERIFF)|(AUTORES|VOICEGUARD|MODERATOR|SHERIFF)_TOKEN)=[^[:space:]#]+" /root/MultiBot-Master/.env; then
      echo 1
    else
      echo 0
    fi
  ' < /dev/null | tr -d '[:space:]' | tail -c 1)

  if [ "$HAS_TOKENS" = "0" ] && [ -r /dev/tty ]; then
    echo "Chưa có Token nào được cấu hình trong .env. Vui lòng nhập Token các bot (bỏ trống + Enter nếu chưa dùng):"
    printf "  • TOKEN_AUTORES: " > /dev/tty
    IFS= read -r IN_AUTORES < /dev/tty
    printf "  • TOKEN_VOICEGUARD: " > /dev/tty
    IFS= read -r IN_VOICEGUARD < /dev/tty
    printf "  • VOICEGUARD_CHANNEL_ID (ID phòng voice 24/7): " > /dev/tty
    IFS= read -r IN_VG_CH < /dev/tty
    printf "  • TOKEN_MODERATOR: " > /dev/tty
    IFS= read -r IN_MODERATOR < /dev/tty
    printf "  • TOKEN_SHERIFF: " > /dev/tty
    IFS= read -r IN_SHERIFF < /dev/tty

    TMP_ENV="$HOME/.multibot_env_tmp"
    cat > "$TMP_ENV" <<EOF_ENV
PORT=8080
TOKEN_AUTORES=$IN_AUTORES
TOKEN_VOICEGUARD=$IN_VOICEGUARD
VOICEGUARD_CHANNEL_ID=$IN_VG_CH
TOKEN_MODERATOR=$IN_MODERATOR
TOKEN_SHERIFF=$IN_SHERIFF
EOF_ENV

    proot-distro login debian --bind "$HOME:/termux_home" -- bash -c '
      mv /termux_home/.multibot_env_tmp /root/MultiBot-Master/.env
      chmod 600 /root/MultiBot-Master/.env
    ' < /dev/null
    echo "  -> Đã lưu cấu hình an toàn vào /root/MultiBot-Master/.env"
  else
    echo "  -> Đã tìm thấy Token trong /root/MultiBot-Master/.env, giữ nguyên cấu hình hiện tại."
  fi

  echo ""
  echo "[5/6] Tạo script khởi chạy & tự động cập nhật trong Termux..."

  cat > "$HOME/start-multibot.sh" <<'EOF_START'
#!/data/data/com.termux/files/usr/bin/bash
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi
pkill -f "bots/widget" >/dev/null 2>&1 || true

LAN_IP=$(ifconfig 2>/dev/null | awk '/inet / && $2 !~ /^127\./ {print $2; exit}')
echo "===================================================="
echo "  🚀 ĐANG KHỞI ĐỘNG MULTIBOT-MASTER TRÊN ANDROID"
echo "===================================================="
echo "  • Dashboard tổng:  http://${LAN_IP:-localhost}:8080"
echo "  • Widget (RPC):    http://${LAN_IP:-localhost}:3000"
echo "  • Nhấn Ctrl + C để dừng toàn bộ hệ thống."
echo "===================================================="

proot-distro login debian -- bash -lc "export HOME=/root PM2_HOME=/root/.pm2 PATH=/opt/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin; cd /root/MultiBot-Master && exec pm2-runtime ecosystem.config.cjs < /dev/null"
EOF_START
  chmod +x "$HOME/start-multibot.sh"

  cat > "$HOME/update-multibot.sh" <<'EOF_UPDATE'
#!/data/data/com.termux/files/usr/bin/bash
echo "🔄 Đang cập nhật MultiBot-Master mới nhất từ GitHub..."
proot-distro login debian -- bash -lc "
  export HOME=/root PATH=/opt/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin &&
  cd /root/MultiBot-Master &&
  git pull --autostash --ff-only origin main &&
  /opt/venv/bin/pip install --no-cache-dir -r requirements.txt &&
  npm install --omit=dev &&
  cd bots/sheriff && npm install --omit=dev &&
  cd ../widget && npm install --omit=dev
" < /dev/null
echo "✅ Đã cập nhật xong! Chạy ./start-multibot.sh để khởi động lại."
EOF_UPDATE
  chmod +x "$HOME/update-multibot.sh"

  mkdir -p "$HOME/.termux/boot"
  cat > "$HOME/.termux/boot/start-multibot.sh" <<'EOF_BOOT'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
sleep 15
( "$HOME/start-multibot.sh" > "$HOME/multibot-boot.log" 2>&1 ) &
EOF_BOOT
  chmod +x "$HOME/.termux/boot/start-multibot.sh"

  echo ""
  echo "[6/6] Hoàn tất cài đặt!"
  echo "====================================================================="
  echo "  ✅ CÀI ĐẶT THÀNH CÔNG! Từ lần sau chỉ cần gõ: ./start-multibot.sh"
  echo "  🔄 Khi có bản mới trên GitHub, chỉ cần gõ:     ./update-multibot.sh"
  echo "====================================================================="

  if [ -r /dev/tty ]; then
    printf "Bạn có muốn khởi động toàn bộ bot NGAY BÂY GIỜ không? (Y/n): " > /dev/tty
    IFS= read -r START_NOW < /dev/tty
    if [ "$START_NOW" != "n" ] && [ "$START_NOW" != "N" ]; then
      exec "$HOME/start-multibot.sh"
    fi
  fi
}

main "$@"
