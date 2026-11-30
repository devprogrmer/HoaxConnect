# HoaxConnect

نسخهٔ آزمایشی دوستان روی ویندوز: [HoaxConnect 0.0.1 Beta](docs/product/friends-beta-release.md).

## راه‌اندازی بتای بسته؛ از صفر تا اولین اتصال

این دستورها برای **یک سرور کنترل، یک سرور ورودی ایران و یک سرور خروجی خارجی**
روی Ubuntu 22.04/24.04 است. برای آزمون تغییر خودکار مسیر، یک سرور ایران دوم با
اینترنت و مسیر مستقل اضافه کنید. فعلاً فقط نسخهٔ ویندوز را وارد بتا کنید؛
[اندروید هنوز VPN عملیاتی ندارد](docs/product/closed-beta-operations.md).
دستورهای هر بخش را فقط روی سروری که در عنوان آن آمده اجرا کنید. به جای
`api.example.com`، `YOU@example.com` و IPهای نمونه، مقدارهای خودتان را بگذارید.
رمز، کلید خصوصی و توکن ثبت Node را در چت یا Git قرار ندهید.

### ۱. آماده‌کردن سرور کنترل

رکورد A دامنهٔ `api.example.com` را به IP این سرور وصل کنید و TCP 80 و 443 را
در فایروال شرکت میزبان باز کنید. روی سرور کنترل (با کاربر دارای `sudo`):

```bash
sudo apt-get update
sudo apt-get install -y git curl docker.io docker-compose-plugin nginx certbot python3-certbot-nginx openssl
sudo systemctl enable --now docker nginx
cd /opt
test -d HoaxConnect/.git || sudo git clone https://github.com/devprogrmer/HoaxConnect.git
cd /opt/HoaxConnect
sudo git fetch origin main
sudo git checkout main
sudo git pull --ff-only origin main
git rev-parse HEAD
```

SHA کامل چاپ‌شده را در دستور زیر جای `COMMIT_SHA` بگذارید. برای اولین نصب، از
شاخهٔ قدیمی `codex/iran-turkey-path-probes` استفاده نکنید؛ کد فعلی روی `main`
است. نصب‌کننده به دست‌کم ۴ گیگابایت فضای خالی نیاز دارد و قبل از اعمال،
اعتبارسنجی بدون تغییر انجام می‌دهد:

```bash
sudo scripts/install.sh --domain api.example.com --email YOU@example.com \
  --source-ref COMMIT_SHA --admin-origin https://api.example.com --dry-run
sudo scripts/install.sh --domain api.example.com --email YOU@example.com \
  --source-ref COMMIT_SHA --admin-origin https://api.example.com
sudo scripts/status.sh --json
curl -fsS https://api.example.com/api/v1/health/ready
```

اگر روی همین سرور سرویس دیگری در TCP 80/443 یا پروژهٔ Compose دیگری با نام
`hoaxconnect` دارید، پیش از نصب تداخل را بررسی کنید. روی سرور قدیمی HoaxNet
دستور پاک‌سازی Docker یا حذف Volume اجرا نکنید.

### ۲. فعال‌کردن ورود Admin روی سرور کنترل

**محدودیت نسخهٔ فعلی:** نصب‌کننده فایل‌های Admin را منتشر نمی‌کند. تنظیمات
`JWT_ISSUER`، `JWT_AUDIENCE`، `ADMIN_ALLOWED_ORIGINS` و کلید رمزنگاری Admin
در env به‌صورت خودکار نوشته و هنگام نصب مجدد حفظ می‌شوند؛ این فایل را با
سطح دسترسی ۰۶۰۰ نگه دارید و کلید را در چت یا Git منتشر نکنید. تا انتشار
فایل‌های Admin طبق مراحل زیر، صفحهٔ `/admin/` در دسترس نخواهد بود.

پنل را از کد همان SHA بسازید. روی سروری که Node.js نصب نیست، از ایمیج Node 22
در Docker استفاده کنید. قبل از اجرا مطمئن شوید ایمیج
`node:22-bookworm-slim` در دسترس است و دست‌کم یک گیگابایت فضای کار دارید.
در مسیر clone `/opt/HoaxConnect`:

```bash
cd /opt/HoaxConnect
sudo install -d -m 755 /var/lib/hoaxconnect/updates/admin
docker run --rm --name hoaxconnect-admin-build --cpus=1 --memory=1g \
  --mount type=bind,src=/opt/HoaxConnect,dst=/source,readonly \
  --mount type=bind,src=/var/lib/hoaxconnect/updates/admin,dst=/publish \
  --tmpfs /work:rw,exec,size=768m \
  --tmpfs /root/.npm:rw,size=512m \
  -w /work node:22-bookworm-slim \
  sh -lc 'cp -a /source/. /work/ && npm ci --no-audit --no-fund && npm run build:admin && cp -a admin-dist/. /publish/'
test -s /var/lib/hoaxconnect/updates/admin/index.html
```

قالب HTTPS نصب‌کننده مسیر `/admin/` را به همین پوشه وصل می‌کند. اگر پیش از
این نسخه پنل را دستی در Nginx تنظیم کرده‌اید، آپدیت همان تنظیم را با قالب
مدیریت‌شدهٔ پروژه جایگزین می‌کند. پس از انتشار فایل‌ها
`curl -I https://api.example.com/admin/` را اجرا کنید. وضعیت HTTP 200 باید
برگردد. اولین ادمین را **فقط یک‌بار** با دستور زیر بسازید و رمز یکتای حداقل
۱۶ کاراکتری را در ورودی تعاملی بدهید:

```bash
HC_API=$(sudo docker ps -q --filter label=com.docker.compose.project=hoaxconnect \
  --filter label=com.docker.compose.service=api)
test -n "$HC_API" && sudo docker exec -it "$HC_API" node dist/admin-bootstrap.js
```

اکنون از `https://api.example.com/admin/` وارد شوید. هر بار بعد از آپدیت،
نسخهٔ تازهٔ فایل‌های Admin را دوباره بسازید و `/admin/` را بررسی کنید؛
کلید رمزنگاری Admin هنگام آپدیت حفظ می‌شود.

### ۳. ثبت Node و نصب Agent؛ روی هر سرور VPN جداگانه

در Admin → **Network → VPN nodes** ابتدا خروجی خارجی و ورودی ایران را با
کشور، IP عمومی، UDP port و CIDR خصوصی **منحصربه‌فرد** ثبت کنید. نمونه:

| نقش | Country | Public endpoint | Client CIDR | WireGuard address |
| --- | --- | --- | --- | --- |
| ایران ۱ | `IR` | `IR1_IP:51820` | `10.88.1.0/24` | `10.88.1.1/24` |
| ایران ۲ | `IR` | `IR2_IP:51820` | `10.88.2.0/24` | `10.88.2.1/24` |
| خروجی | `TR` یا `DE`/`NL` | `EXIT_IP:51820` | `10.88.10.0/24` | `10.88.10.1/24` |

برای نصب از داخل پنل، روی هر Node گزینهٔ **Install via SSH** را بزنید. پنل
پیش از اولین نصب هر نسخه، روی سرور کنترل بستهٔ تصویر آماده را می‌سازد:

```bash
cd /opt/HoaxConnect
git pull --ff-only origin main
sudo scripts/prepare-node-bundle.sh
```

بسته زیر `/var/lib/hoaxconnect/node-bundles` می‌ماند و API آن را با SSH و
بررسی SHA-256 به Node منتقل می‌کند. روی نود Docker و Compose باید نصب باشند؛
نود برای دریافت کد و تصویر به GitHub، رجیستری Docker یا npm وصل نمی‌شود.
اگر نود خام حتی به مخزن بسته‌های سیستم‌عامل هم دسترسی ندارد، Docker و
Compose را باید ابتدا از بسته‌های سازگار با همان سیستم‌عامل روی آن نصب کرد.
پس از هر `scripts/update.sh` بسته را برای SHA جدید دوباره بسازید.

پنل
اثر انگشت کلید SSH همان IP عمومی را نمایش می‌دهد؛ آن را با کنسول شرکت میزبان
یا `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` روی همان سرور مقایسه
کنید و فقط بعد از تطبیق، رمز SSH کاربر root را در پنل وارد کنید. این رمز
فقط برای همان اجرای نصب در حافظهٔ API نگهداری می‌شود و در دیتابیس ذخیره
نمی‌شود. SSH روی TCP 22 و دسترسی root با رمز باید از سرور کنترل به Node
ممکن باشد. سرور مقصد باید Ubuntu/Debian با apt و systemd، فضای کافی برای
Docker و دسترسی به GitHub، رجیستری ECR و مخزن بسته‌ها داشته باشد. پنل
بسته را منتقل، Agent را با توکن تازه ثبت، توکن را حذف و تا heartbeat
معتبر صبر می‌کند. اگر نصب ناموفق شد، وضعیت Failed و دلیل کلی در پنل دیده
می‌شود؛ لاگ سرور مقصد را برای جزئیات بررسی کنید. پورت UDP Node و پورت لینک
Route Group را در فایروال شرکت میزبان باز کنید.

مسیر دستی جایگزین: برای **هر Node** گزینهٔ **Enroll agent** را بزنید و Node ID
و توکن یک‌بارمصرف همان Node را بردارید. سپس روی هر سرور VPN:

```bash
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-plugin nftables wireguard-tools iproute2 git curl
sudo systemctl enable --now docker
sudo modprobe wireguard
echo 'net.ipv4.ip_forward = 1' | sudo tee /etc/sysctl.d/90-hoaxconnect-vpn.conf
sudo sysctl --system
ip route show default
cd /opt
test -d HoaxConnect/.git || sudo git clone https://github.com/devprogrmer/HoaxConnect.git
cd /opt/HoaxConnect
sudo git fetch origin main
sudo git checkout main
sudo git pull --ff-only origin main
sudo cp deploy/vpn-node.env.example deploy/vpn-node.env
sudo chmod 600 deploy/vpn-node.env
sudoedit deploy/vpn-node.env
```

در env، `HOAXCONNECT_BACKEND_URL` را دامنهٔ HTTPS،
`HOAXCONNECT_VPN_NODE_ID` و `HOAXCONNECT_ENROLLMENT_TOKEN` را از پنل،
`HOAXCONNECT_PUBLIC_ENDPOINT` را IP و پورت **همان Node**،
`HOAXCONNECT_WG_ADDRESS` را طبق جدول، و
`HOAXCONNECT_EGRESS_INTERFACE` را نام بعد از `dev` در `ip route show default`
قرار دهید. قبل از اجرا، UDP 51820 را در فایروال شرکت میزبان و سیستم باز کنید.
پورت لینک Route Group، مثلاً UDP 51830، روی خروجی هم باید باز باشد.

```bash
sudo docker compose -f deploy/vpn-node.compose.yml config -q
sudo docker compose -f deploy/vpn-node.compose.yml up -d --build
sudo docker compose -f deploy/vpn-node.compose.yml logs --tail 100 vpn-agent
sudo wg show
```

بعد از ثبت موفق Agent، خط `HOAXCONNECT_ENROLLMENT_TOKEN=` را از env حذف و
کانتینر را دوباره بسازید. Volume وضعیت Agent را حذف نکنید:

```bash
sudo sed -i '/^HOAXCONNECT_ENROLLMENT_TOKEN=/d' deploy/vpn-node.env
sudo docker compose -f deploy/vpn-node.compose.yml up -d --force-recreate
```

### ۴. ساخت لینک و آزمون کلاینت ویندوز

وقتی همهٔ Nodeها در پنل Online شدند، در **Network → Route groups → Add
group** خروجی و ورودی‌های ایران را انتخاب کنید. برای لینک یک `/24` یکتا، مثلاً
`10.253.17.0/24`، و UDP port خروجی، مثلاً `51830`، وارد کنید. ترتیب دکمه‌ها:
**Check health → Stage → Check health (handshake تازه) → Activate**.
دکمهٔ **Auto tunnel** همین ترتیب را پس از آماده‌شدن کلیدها و handshakeها
انجام می‌دهد و اگر مسیر آماده نشد، گروه Stage شده را Disable می‌کند.
Online بودن Agent به تنهایی عبور ترافیک را ثابت نمی‌کند.

از اجرای سبز workflow **Windows** در GitHub Actions، artifact با نام
`HoaxConnect-Windows-x64` را دانلود و فایل Setup را روی Windows 10/11
آزمایشی نصب کنید. این artifact تستی، انتشار عمومیِ امضاشده نیست. یک حساب و
اشتراک آزمایشی معتبر لازم است. برنامهٔ آزمایشی را برای routing انتخاب کنید،
کشور خروجی را بزنید و Connect کنید. خروجی واقعی TCP/UDP، IP خروجی، `wg show`
روی Nodeها، و قطع/وصل را بسنجید. برای آزمون سوییچ، ایران دوم را با مسیر مستقل
اضافه و افت کنترل‌شدهٔ مسیر اول را ثبت کنید. اتصال‌های TCP موجود ممکن است
در لحظهٔ تغییر مسیر قطع و دوباره برقرار شوند؛ حفظ بی‌وقفهٔ هر Session تضمین
نشده است.

### ۵. بتا، نگهداری و قابلیت‌های اختیاری

پس از اثبات ترافیک واقعی، ۱۰ تا ۲۰ کاربر آزمایشی بسازید و کمپین حداقل
۷روزه را از **Closed beta** آغاز کنید؛ جزئیات و معیارهای حضور در
[راهنمای بتا](docs/product/closed-beta-operations.md) است. روزانه
`sudo scripts/status.sh --json` و `sudo scripts/backup.sh` را روی سرور کنترل
اجرا و نسخهٔ بکاپ را خارج از سرور نگه دارید. بازیابی را در میزبان جداگانه
تمرین کنید. [راه‌اندازی اختیاری OpenAI](docs/AI_ASSISTANT_SETUP.md) و درگاه
پرداخت برای نخستین آزمون تونل الزامی نیستند.

جزئیات فیلدهای پنل، خطاها و تونل در
[راهنمای کامل فارسی](docs/FA_BEGINNER_INSTALL_AND_ADMIN_GUIDE.md) و
[عملیات Route Group](docs/ROUTE_GROUP_OPERATIONS.md) آمده است. برخی مثال‌های
قدیمی راهنمای کامل هنوز شاخهٔ آزمایشی را نشان می‌دهند؛ برای نصب جدید همین
README و SHA از `main` ملاک است.

HoaxConnect contains the backend control plane, Admin UI, React/Electron Windows
client, VPN node agent, and Ubuntu deployment tooling. The control-plane
installer currently provides:

- Immutable source releases under `/opt/hoaxconnect/releases`.
- Docker Compose deployment of the API and PostgreSQL.
- API binding on `127.0.0.1:3100` with no published PostgreSQL port.
- Nginx routing, Certbot TLS, generated secrets, and health-gated activation.
- Safe update, verified backup, transactional restore, status, and uninstall.
- Preservation of configuration, releases, backups, and database volume.
- A guarded disposable-host end-to-end test harness.

The Admin UI requires the manual publication step above. Android remains an
incomplete separate effort. A signed public Windows release and physical
network validation have separate gates.

## Requirements

Use Ubuntu 22.04 or newer with root access, a public IPv4 address, a domain
pointing to the server, and inbound TCP ports 80 and 443. Git, Docker Compose
v2, Nginx, Certbot, curl, OpenSSL, Node.js, and npm are required.

The repository is public. Clone it over HTTPS or SSH. Never commit private
keys, tokens, environment files, or generated secrets.

```bash
git clone git@github.com:devprogrmer/HoaxConnect.git
cd HoaxConnect
```

Use reviewed commit SHAs for production operations.

## Validate and install

Dry-run validation makes no changes:

```bash
sudo scripts/install.sh \
  --domain api.example.com \
  --email admin@example.com \
  --source-ref COMMIT_SHA \
  --admin-origin https://admin.example.com \
  --dry-run
```

Install with production TLS:

```bash
sudo scripts/install.sh \
  --domain api.example.com \
  --email admin@example.com \
  --source-ref COMMIT_SHA \
  --admin-origin https://admin.example.com
```

`--staging-http` is only for explicitly authorized staging workflows.

For servers behind asymmetric or outbound NAT, pass the public IPv4 address used by the domain with `--public-ip`. Without this option, the installer discovers the outbound public IPv4 address.

## Status

```bash
sudo scripts/status.sh
sudo scripts/status.sh --json
```

Status reports release, health, containers, certificate expiry, API binding,
PostgreSQL exposure, and volume identity without printing secrets.

## Update

```bash
sudo scripts/update.sh --source-ref COMMIT_SHA
```

Updates create a verified backup before candidate startup and activate only
after health checks pass. Failed builds or readiness checks restore the prior
API release and Nginx configuration. Database migrations are not automatically
reversed; the update log records the recovery backup.

## Backup and restore

```bash
sudo scripts/backup.sh --output /var/backups/hoaxconnect
```

The command prints `BACKUP_ARCHIVE=/path/to/archive.tar.gz`. Archives use mode
`0600` and contain the PostgreSQL dump, deployment metadata, checksums, and
schema identity.

Restore requires explicit authorization:

```bash
sudo scripts/restore.sh \
  --backup /var/backups/hoaxconnect/BACKUP_FILE.tar.gz \
  --confirm-restore
```

Restore verifies the archive, creates a pre-restore backup, stops API traffic,
restores PostgreSQL, restarts the API, and checks readiness. Failed restores
attempt recovery from the pre-restore backup.

## Safe uninstall

```bash
sudo scripts/uninstall.sh --yes
```

Uninstall creates a backup first, stops only HoaxConnect containers, and
removes only its owned Nginx configuration. It preserves:

- `/etc/hoaxconnect`
- `/var/lib/hoaxconnect`
- `/var/backups/hoaxconnect`
- `/opt/hoaxconnect`
- Docker volume `hoaxconnect_pgdata`

Stage 2B-B intentionally has no data-purge option.

## Local verification

```bash
scripts/tests/run.sh
npm ci
npm run lint
npm run build
npm --prefix backend ci
npm --prefix backend test
npm --prefix backend run build
```

## Disposable-host E2E

Never target the build server or production. Use a disposable Ubuntu server
and a temporary public domain resolving to it:

```bash
HC_INTEGRATION_CONFIRM=YES \
HC_INTEGRATION_EXECUTE=1 \
HC_INTEGRATION_HOST=203.0.113.10 \
HC_INTEGRATION_DOMAIN=e2e-api.example.com \
HC_INTEGRATION_EMAIL=admin@example.com \
HC_INTEGRATION_IDENTITY_FILE=/root/.ssh/e2e_key \
  scripts/tests/integration-control-plane.sh
```

Success must end with `STAGE2B_PORTABLE_DEPLOYMENT_E2E_OK`. Local tests are not
a substitute for this disposable-host result.

## Persistent paths

- Configuration and secrets: `/etc/hoaxconnect`
- Releases: `/opt/hoaxconnect`
- Runtime and update records: `/var/lib/hoaxconnect`
- Verified backups: `/var/backups/hoaxconnect`
- Maintenance logs: `/var/log/hoaxconnect`
- PostgreSQL volume: `hoaxconnect_pgdata`

Keep encrypted off-server copies of important backups and test restoration
regularly.
