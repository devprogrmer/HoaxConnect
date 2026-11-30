# آموزش صفر تا صد نصب و مدیریت HoaxConnect

این راهنما برای اپراتوری نوشته شده که با Linux، Docker و WireGuard آشنا نیست.
دستورها را فقط روی سرور مشخص‌شده اجرا کنید و مقدارهای نمونه را با اطلاعات
واقعی خودتان جایگزین کنید.

> پنل می‌تواند Agent را با SSH روی سرور ثبت‌شده نصب کند. اثر انگشت SSH را
> از کنسول میزبان تأیید کنید؛ رمز root فقط برای همان نصب استفاده می‌شود و
> در دیتابیس ذخیره نمی‌شود. اگر SSH با رمز در دسترس نیست، نصب دستی پایین
> همین راهنما جایگزین است. ساخت و فعال‌کردن Route Group از پنل انجام می‌شود.

## 1. چیزی که لازم دارید

- یک سرور کنترل با Ubuntu 22.04 یا 24.04، دامنه، پورت TCP 80 و 443؛
- حداقل یک سرور ایران و یک سرور خروجی در هر کشور دلخواه با Ubuntu 22.04/24.04 یا Debian 12؛
- برای Multi-entry واقعی، دو یا چند سرور ایران با مسیرهای اینترنت متفاوت؛
- دسترسی root به سرورها و دسترسی به DNS دامنه؛
- پورت UDP انتخاب‌شده روی Firewall شرکت میزبان و خود سرور ترکیه؛
- CIDRهای خصوصی بدون هم‌پوشانی.

نمونهٔ امن برای اولین آزمایش:

| نقش | نام | Public endpoint | Client CIDR | UDP |
|---|---|---|---|---|
| کنترل | `api.example.com` | TCP 80/443 | — | — |
| ایران ۱ | `ir-1` | `IR1_IP:51820` | `10.88.1.0/24` | 51820 |
| ایران ۲ | `ir-2` | `IR2_IP:51820` | `10.88.2.0/24` | 51820 |
| خروجی آلمان | `de-1` | `DE_IP:51820` | `10.88.10.0/24` | 51820 |
| لینک Route Group | `iran-to-germany` | `DE_IP:51830` | `10.253.17.0/24` | 51830 |

هیچ‌کدام از این شبکه‌ها نباید با LAN، Docker، شبکهٔ سرویس فعلی یا یکدیگر
هم‌پوشانی داشته باشند.

## 2. نصب Control Plane

ابتدا رکورد `A` دامنه را روی IP سرور کنترل قرار دهید. سپس روی همان سرور:

```bash
apt-get update
apt-get install -y git curl
cd /opt
test -d HoaxConnect/.git || git clone https://github.com/devprogrmer/HoaxConnect.git
cd HoaxConnect
git fetch --all --prune
git checkout main
git pull --ff-only origin main
git rev-parse HEAD
```

SHA چاپ‌شده را کپی کنید و ابتدا Dry Run بگیرید:

```bash
sudo scripts/install.sh \
  --domain api.example.com \
  --email YOUR_EMAIL@example.com \
  --source-ref COMMIT_SHA \
  --admin-origin https://api.example.com \
  --dry-run
```

اگر خطایی نبود، همان دستور را بدون `--dry-run` اجرا کنید. سپس:

```bash
sudo scripts/status.sh
sudo scripts/status.sh --json
curl -fsS https://api.example.com/api/v1/health/ready
```

خروجی Status باید `ready` باشد. PostgreSQL نباید روی اینترنت Publish شده باشد.

## 3. ساخت اولین Superadmin

کانتینر API را پیدا و Bootstrap تعاملی را اجرا کنید:

```bash
HC_API=$(docker ps -q \
  --filter label=com.docker.compose.project=hoaxconnect \
  --filter label=com.docker.compose.service=api)
test -n "$HC_API" && docker exec -it "$HC_API" node dist/admin-bootstrap.js
```

ایمیل و یک رمز منحصربه‌فرد حداقل ۱۶ کاراکتری وارد کنید. این عملیات فقط یک‌بار
اجرا می‌شود. سپس وارد `https://api.example.com/admin/` شوید.

نصب‌کنندهٔ فعلی مسیر Admin را در Nginx می‌سازد ولی فایل‌های Admin UI را
خودکار منتشر نمی‌کند. تنظیمات ورود و کلید رمزنگاری را نیز می‌سازد. پیش از ورود به پنل،
مراحل دستی بخش ۲ [README](../README.md) را انجام دهید. از اجرای پنل
Development روی اینترنت خودداری کنید.

## 4. ثبت یک VPN Node در پنل

در **Network → VPN nodes → Register node** این فیلدها را پر کنید:

- **Display name:** مانند `Iran 1`، `Germany 1` یا `Netherlands 1`؛
- **Country code:** برای ایران `IR` و برای خروجی‌ها مانند `TR`، `DE`، `NL` یا `SE`؛
- **Region/City:** نام منطقه و شهر؛
- **Hostname:** نام یکتا مثل `ir-1.example.internal`؛
- **Public endpoint:** IP عمومی و پورت، مانند `203.0.113.10:51820`؛
- **Client tunnel CIDR:** برای هر سرور CIDR یکتا مثل `10.88.1.0/24`؛
- **WireGuard listen port:** معمولاً `51820`؛
- **Peer capacity:** ظرفیت عملی اولیه، مثلاً `100`؛
- **Reason:** دلیل ثبت، حداقل ۸ کاراکتر.

ثبت Node فقط موجودی پنل را می‌سازد؛ هنوز چیزی روی سرور نصب نشده است.

برای نصب خودکار، کنار همان Node روی **Install via SSH** بزنید. اثر انگشت
پیش از نصب، روی سرور کنترل از شاخهٔ main به‌روز شده
`sudo scripts/prepare-node-bundle.sh` را اجرا کنید؛ پنل فقط بستهٔ هم‌نسخهٔ
Backend را می‌پذیرد. بستهٔ آماده از راه SSH منتقل می‌شود و نود هنگام نصب
Agent به GitHub یا رجیستری Docker نیاز ندارد. Docker و Compose باید از قبل
روی نود موجود باشند؛ برای سرور کاملاً بدون دسترسی به مخازن سیستم‌عامل، نصب
آفلاین این دو پیش‌نیاز باید متناسب با نسخهٔ سیستم‌عامل انجام شود.

اثر انگشت
نمایش‌داده‌شده را با کنسول سرور یا خروجی
`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` مقایسه کنید؛ اگر متفاوت
است ادامه ندهید. رمز SSH کاربر root و دلیل نصب را وارد کنید. پنل Agent را
نصب می‌کند و پس از heartbeat معتبر، وضعیت Online را نشان می‌دهد. پورت TCP
22 باید از Control Plane به Node باز باشد؛ پورت UDP 51820 نیز باید از شبکه
برای WireGuard قابل دسترسی باشد. در صورت شکست، روی سرور مقصد وضعیت Docker و
لاگ Agent را بررسی و دوباره با نصب خودکار اقدام کنید.

برای نصب دستی جایگزین، بعد از ذخیره، کنار Node روی **Enroll agent** بزنید، دلیل را وارد کنید و
`Node ID` و `Enrollment Token` را همان لحظه کپی کنید. توکن ۱۵ دقیقه اعتبار
دارد، فقط یک‌بار مصرف می‌شود و بعداً دوباره نمایش داده نمی‌شود.

## 5. نصب Agent روی هر سرور ایران یا ترکیه

این بخش را جداگانه روی هر VPN Node اجرا کنید. اول پیش‌نیازها:

```bash
apt-get update
apt-get install -y docker.io docker-compose-plugin nftables wireguard-tools curl git
modprobe wireguard
cat >/etc/sysctl.d/90-hoaxconnect-vpn.conf <<'EOF'
net.ipv4.ip_forward = 1
EOF
sysctl --system
ip route show default
```

در خروجی دستور آخر، نام Interface بعد از `dev` را یادداشت کنید؛ معمولاً
`eth0` یا `ens3` است. سپس پروژه را دریافت کنید:

```bash
cd /opt
test -d HoaxConnect/.git || git clone https://github.com/devprogrmer/HoaxConnect.git
cd /opt/HoaxConnect
git fetch origin main
git checkout main
git pull --ff-only origin main
cp deploy/vpn-node.env.example deploy/vpn-node.env
chmod 600 deploy/vpn-node.env
nano deploy/vpn-node.env
```

فایل را برای همان سرور تنظیم کنید:

```dotenv
HOAXCONNECT_BACKEND_URL=https://api.example.com
HOAXCONNECT_VPN_NODE_ID=NODE_ID_FROM_PANEL
HOAXCONNECT_ENROLLMENT_TOKEN=ONE_TIME_TOKEN_FROM_PANEL
HOAXCONNECT_PUBLIC_ENDPOINT=THIS_SERVER_PUBLIC_IP:51820
HOAXCONNECT_EGRESS_INTERFACE=eth0
HOAXCONNECT_WG_INTERFACE=hcx0
HOAXCONNECT_WG_ADDRESS=10.88.1.1/24
HOAXCONNECT_WG_PORT=51820
HOAXCONNECT_CAPACITY_PEERS=100
HOAXCONNECT_RECONCILE_INTERVAL_MS=15000
```

در `HOAXCONNECT_WG_ADDRESS`، آدرس `.1` از Client CIDR همان Node را بنویسید؛
مثلاً برای `10.88.2.0/24` مقدار `10.88.2.1/24`. سپس:

```bash
docker compose -f deploy/vpn-node.compose.yml config -q
docker compose -f deploy/vpn-node.compose.yml up -d --build
docker compose -f deploy/vpn-node.compose.yml ps
docker compose -f deploy/vpn-node.compose.yml logs --tail 100 vpn-agent
```

وقتی Log نشان داد Agent ثبت و Reconcile شده، توکن را از فایل حذف و کانتینر
را Recreate کنید:

```bash
sed -i '/^HOAXCONNECT_ENROLLMENT_TOKEN=/d' deploy/vpn-node.env
docker compose -f deploy/vpn-node.compose.yml up -d --force-recreate
```

Volume مربوط به Agent را پاک نکنید؛ Identity و کلیدهای خصوصی آن داخل همان
Volume هستند. حذف Volume یعنی نیاز به لغو Credential و Enrollment مجدد.

## 6. Firewall

در Firewall شرکت میزبان و Firewall سیستم:

- روی هر Node، UDP پورت `51820` را باز کنید؛
- روی سرور خروجی، UDP پورت Route Group مثل `51830` را نیز باز کنید؛
- TCP 22 را فقط برای IP مدیریتی خودتان باز نگه دارید؛
- Backend فقط به TCP 443 نیاز دارد؛ PostgreSQL نباید عمومی شود.

اگر UFW فعال است، نمونه:

```bash
ufw allow 51820/udp
# فقط روی ترکیه:
ufw allow 51830/udp
ufw status verbose
```

## 7. اطمینان از Online شدن Node

در پنل **VPN nodes**، Node باید بعد از حداکثر حدود ۳۰ ثانیه `Online` شود و
زمان Last report تازه باشد. روی خود سرور نیز:

```bash
wg show hcx0
nft list table inet hoaxconnect
docker compose -f /opt/HoaxConnect/deploy/vpn-node.compose.yml \
  logs --tail 100 vpn-agent
```

Online فقط یعنی Agent با Backend ارتباط دارد؛ هنوز کیفیت مسیر ایران تا خروجی
را ثابت نمی‌کند.

## 8. ساخت تونل ایران به خروجی دلخواه

پس از Online شدن همهٔ Nodeها وارد **Network → Route groups → Add group** شوید:

1. نامی مثل `Iran entries → Germany 1` وارد کنید؛
2. Egress gateway را از هر کشور غیرایرانی انتخاب کنید؛
3. سرورهای ایران را به ترتیب اولویت انتخاب کنید؛
4. یک `/24` خصوصی یکتا مثل `10.253.17.0/24` وارد کنید؛
5. UDP link port ترکیه، مثلاً `51830` را وارد کنید؛
6. دلیل تغییر را بنویسید و ذخیره کنید.

سپس این ترتیب را دقیق رعایت کنید:

1. **Check health:** Inventory و Key exchange باید آماده شوند؛
2. **Stage:** رابط‌های WireGuard لینک ساخته می‌شوند، اما هنوز ترافیک کاربران
   Route نمی‌شود؛
3. دوباره **Check health:** باید Fresh handshake و `transport_ready` ببینید؛
4. **Activate:** Policy route، مسیر برگشت، Forwarding و NAT خروجی فعال می‌شود؛
5. برای توقف امن، **Disable** را بزنید؛ Agentها Route، NAT و Interfaceهای متعلق
   به آن گروه را جمع می‌کنند.

گزینهٔ **Auto tunnel** مراحل انتظار برای تبادل کلید، Stage، انتظار برای
handshake تازه و Activate را پشت سر هم اجرا می‌کند. اگر handshake کامل نشد،
گروه Stage شده را Disable می‌کند و پیام خطا می‌دهد. بدون بازبودن UDP لینک
روی سرور خروجی، فعال‌سازی موفق نمی‌شود.

اگر Control Plane بیش از ۴۵ ثانیه در دسترس نباشد، Agent مسیر گروه را Fail-closed
جمع می‌کند. بعد از خطا ابتدا Disable، مشکل را رفع، سپس Stage و Activate کنید.

## 9. Multi-path و سوییچ مسیر

در یک Route Group می‌توانید چند Iran entry قرار دهید. کلاینت Windows در حالت
`Auto — game-aware` برای بازی رقابتی سه مسیر و برای برنامهٔ معمولی دو مسیر
درخواست می‌کند. مسیرها گرم نگه داشته می‌شوند و کنترل کیفیت بر اساس RTT، Loss،
Jitter و تازگی Probe انجام می‌شود.

هر Route Group چند ورودی ایران را به یک خروجی مشخص وصل می‌کند. می‌توانید هم‌زمان
گروه‌های جدا برای ترکیه، آلمان، هلند و چند خروجی در یک کشور بسازید. کلاینت فقط
خروجی‌های سالمی را نشان می‌دهد که Route Group فعال دارند و هنگام اتصال، کشور و
Region انتخابی را به Backend می‌فرستد. Backend میان چند Gateway هم‌کشور، گزینهٔ
کم‌بارتر و دارای ظرفیت را انتخاب می‌کند.

توپولوژی Relay صریح `Iran 1 → Iran 2 → Egress` با Route Group مستقیم یکی نیست.
قبل از ادعای Failover بدون قطع Session باید آن را با دو ایران واقعی، یک خروجی
و کلاینت Windows آزمایش کنید.

## 10. معنی تب‌های پنل

| تب | کاربرد |
|---|---|
| Overview | خلاصهٔ کاربران، Sessionها، Nodeها و وضعیت سرویس |
| Alerts | هشدارهای Node آفلاین، محدودیت دستگاه و رخدادهای عملیاتی |
| Closed beta | اجرای کمپین بتای ۷روزه و کنترل معیار پذیرش |
| Traffic usage | مشاهدهٔ RX/TX و مصرف ثبت‌شده |
| Users | جست‌وجوی کاربر، تعلیق/مسدودسازی و مدیریت دستگاه‌ها |
| Sessions | Sessionهای کاربری و ورودها |
| Plans | قیمت، حجم، مدت، Device limit و Concurrent session |
| Game catalog | Process، Region، TCP/UDP، CIDR و Route profile بازی‌ها |
| Subscriptions | تمدید، افزایش ترافیک و تغییر Plan |
| Payments | تراکنش و وضعیت Verify درگاه |
| VPN nodes | ثبت Node، CIDR/Port، Enrollment و سلامت Agent |
| Route groups | طراحی، Stage، Preflight، Activate و Disable تونل |
| Audit & access | سابقهٔ تغییرات ادمین و دلیل هر عملیات |
| Integrations | Credentialهای Zarinpal، sms.ir و OpenAI؛ فقط Secret واقعی وارد شود |
| Admin accounts | ساخت اپراتور و نقش‌های Superadmin/Admin/Support/Read-only |

## 11. تست اولین اتصال

قبل از مشتری واقعی:

1. یک Plan فعال بسازید؛
2. یک کاربر آزمایشی و Subscription فعال داشته باشید؛
3. Route Group را Activate کنید؛
4. در Windows Client بازی یا EXE آزمایشی را انتخاب کنید؛
5. Location و `Auto — game-aware` را انتخاب و Connect کنید؛
6. Public IP پردازش انتخاب‌شده باید ترکیه باشد؛ ترافیک برنامه‌های انتخاب‌نشده
   باید از اینترنت عادی خارج شود؛
7. روی Nodeها `wg show` و در پنل Traffic/Session را بررسی کنید؛
8. در آزمایش کنترل‌شده یکی از مسیرهای ایران را مختل و Failover را ثبت کنید؛
9. بعد از Disconnect مطمئن شوید Peer و Ruleهای موقت پاک شده‌اند.

## 12. خطاهای رایج

- **Node Offline:** Backend URL، ساعت سیستم، HTTPS، Log Agent و Token را چک کنید.
- **Token invalid/expired:** از پنل توکن تازه بسازید؛ توکن قبلی قابل استفاده نیست.
- **Preflight inventory incomplete:** CIDR/Port خالی، Node آفلاین یا Endpoint اشتباه است.
- **Key exchange incomplete:** Agentها هنوز Poll نکرده‌اند؛ Logها و Volume state را چک کنید.
- **Handshake missing:** UDP خروجی بسته، IP/Port اشتباه یا Forwarding غیرفعال است.
- **Activate غیرفعال:** بعد از Stage دوباره Check health بزنید؛ همهٔ اعضا باید Fresh باشند.
- **تداخل شبکه:** برای هر Node و Route Group CIDR کاملاً مجزا انتخاب کنید.
- **اتصال هست ولی اینترنت نیست:** `ip_forward`، egress interface و NAT خروجی را بررسی کنید.

## 13. نگهداری

روی Control Plane روزانه Backup بگیرید:

```bash
sudo scripts/status.sh --json
sudo scripts/backup.sh --output /var/backups/hoaxconnect
```

برای Update فقط از SHA بازبینی‌شده استفاده کنید:

```bash
sudo scripts/update.sh --source-ref NEW_COMMIT_SHA
```

حداقل ماهی یک‌بار Restore را روی سرور جداگانه تمرین کنید. رمزها، Tokenها، فایل
`vpn-node.env`، Backup دیتابیس و کلید Code Signing را داخل Git قرار ندهید.

## 14. ترتیب پیشنهادی برای اولین راه‌اندازی شما

1. Control Plane و Superadmin؛
2. یک Node خروجی در کشور دلخواه؛
3. یک Node ایران؛
4. Route Group مستقیم و تست Windows؛
5. افزودن ایران دوم؛
6. تست Failover و Packet loss؛
7. سپس Plan، پرداخت، کاربران آزمایشی و Closed beta.

تا زمانی که تست واقعی انجام نشده، فقط Online بودن Agent یا سبز بودن CI را به
معنای کیفیت شبکه و برتری نسبت به سرویس‌های تجاری تلقی نکنید.
