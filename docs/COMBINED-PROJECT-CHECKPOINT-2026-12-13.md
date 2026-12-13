# تبدیل مفید — checkpoint ممیزی ۱۳ دسامبر ۲۰۲۶

**زمان ممیزی:** 2026-12-13، حدود 04:10 UTC  
**مخازن:** [Tabdeal](https://github.com/Mehran0960/tabdeal-ai-trader-public) · [Mofid](https://github.com/Mehran0960/mofid-ai-trader)

## تصمیم اجرایی

**حالت سامانه: RESEARCH / SHADOW / PAPER ONLY. اجرای زندهٔ خودکار در هر دو کارگزاری غیرفعال می‌ماند.**

این پروژه یک لایهٔ اطلاعات و پژوهش مشترک با دو آداپتور مستقل venue-native است؛ نه یک سفارش‌گذار مشترک. قیمت، واحد مظنه، کارمزد، نقدشوندگی، وضعیت حساب، Paper ledger و چرخهٔ سفارش مفید و تبدیل نباید با یکدیگر مخلوط شوند.

## اصلاحات انجام‌شده در این ممیزی

- PR [Mofid #60](https://github.com/Mehran0960/mofid-ai-trader/pull/60) ادغام شد: اجرای پژوهش تاریخی هم‌پوشان دیگر اجرای درحال‌انجام را لغو نمی‌کند و در صف می‌ماند.
- تست زمان‌بندی supervisor مفید اصلاح شد تا cronهای واقعی UTC را با پنجره‌های تهران تطبیق دهد؛ commit: [28004a5](https://github.com/Mehran0960/mofid-ai-trader/commit/28004a5dd280aac4e8155a9026d356d3301ba952).
- اجرای [Mofid safety engine check #49064660573](https://github.com/Mehran0960/mofid-ai-trader/actions/runs/49064660573) موفق شد: 389 تست Python، تست‌های Node، بررسی نحو Worker و smoke test فقط‌خواندنی.
- اجرای push مربوط به account snapshot خارج از پنجرهٔ مجاز تشخیص داده شد و پیش از مرحلهٔ خواندن اطلاعات ورود skip شد: [run #49064660606](https://github.com/Mehran0960/mofid-ai-trader/actions/runs/49064660606).
- هیچ سفارش، لغو سفارش، تغییر اهرم، انتقال وجه، برداشت یا تغییر موجودی انجام نشد. هیچ Worker، Cron، Secret یا پایگاه‌دادهٔ پروژهٔ نامرتبطی جابه‌جا یا بازپیکربندی نشد.

## وضعیت عملیاتی مشاهده‌شده

### لایهٔ اطلاعات مشترک

Worker مربوط به `mofid-cross-asset-watch` مستقر و از Tabdeal با Service Binding و از Mofid به‌صورت فقط‌خواندنی مصرف می‌شود. در بررسی زندهٔ 04:02 UTC:

- 15 ردیف قیمت جهانی و 120 خبر در snapshot موجود بود.
- فقط 1 قیمت از 15 قیمت در پنجرهٔ freshness لازم تازه بود؛ 14 قیمت متعلق به بازارهای بسته بودند.
- وضعیت `/trading-context` برابر `DEGRADED` بود و مجوز سفارش، دستور خرید/فروش و احتمال کالیبره‌شده همگی غیرفعال/تهی بودند.
- همگام‌سازی تقویم جزئی بود (`BLS HTTP 403`) و دادهٔ مشتقات عمومی برای 2 نماد از 4 نماد کامل بود.

این وضعیت fail-closed صحیح است: زمینهٔ کلان می‌تواند برای پژوهش نمایش داده شود، اما تا تأیید قیمت محلی کافی نباید به سیگنال قابل‌اجرا ارتقا یابد.

### Mofid

- اجرای ingest در [run #49053849560](https://github.com/Mehran0960/mofid-ai-trader/actions/runs/49053849560) از نظر workflow موفق بود، اما در زمان اجرا خارج از پنجرهٔ بازار بود؛ نتیجهٔ ingest برابر `OUTSIDE_TEHRAN_MARKET_RUNNER_WINDOW` و اسکن برابر `NO_HISTORY` بود. این اجرا اثبات دریافت قیمت نیست.
- Worker `mofid-market-monitor` آخرین وضعیت قابل‌مشاهدهٔ خود را با صفر ردیف snapshot گزارش می‌کرد؛ `/latest` نیز خالی بود.
- در D1 مفید، جدول‌های snapshot محلی شامل `broker_market_snapshots`، `market_snapshots` و `mofid_native_quotes` در زمان ممیزی ردیف قابل‌استفاده نداشتند.
- تلاش‌های قبلی منبع TSETMC در مسیر Worker با `HTTP 530` یا timeout و دادهٔ کهنه روبه‌رو شده بودند.
- زمان‌بندی FundAI غیرفعال باقی می‌ماند تا کلید معتبر و سقف اعتبار/هزینه تأیید شود.
- مسیر ارسال آنلاین و آفلاین سفارش همچنان قفل است؛ لغو، partial-fill و pre-open revalidation برای چرخهٔ عمومی سفارش به‌طور کامل تأیید نشده‌اند.

**مسدودکنندهٔ اولویت‌دار مفید:** بازیابی یک منبع قیمت داخلی قابل‌اعتماد و اثبات ذخیره‌شدن ردیف تازه در D1، با timestamp/coverage معتبر، پیش از هر تحلیل معاملاتی.

### Tabdeal

- D1 مربوط به `tabdeal-mvp-shadow` شامل 96,042 کندل یک‌دقیقه‌ای در 16 نماد بود؛ جدیدترین دقیقهٔ ثبت‌شده در ممیزی 04:00 UTC بود.
- آخرین snapshot موتور فرصت‌های دو‌بازاری 8 بازار را ارزیابی کرد، اما 0 نامزد و 0 مورد واجد شرایط Paper داشت. پوشش 1m/5m/15m حاضر بود؛ افق‌های 1h/4h/1d هنوز آماده نبودند.
- نمونهٔ تازهٔ signal markout پس از هزینه منفی بود: متوسط 60 دقیقه‌ای حدود `-124.82 bps` در زیرمجموعهٔ بررسی‌شده.
- Paper ledger دو quote asset را جدا نگه می‌دارد. وضعیت تجمیعی به معادل `-0.83447 USDT` PnL تحقق‌یافته، 3 معاملهٔ بسته‌شده، 0 برد و 3 باخت اشاره داشت. این مبلغ Paper است، نه زیان واقعی حساب. رخدادهای quote-native نیز جدا ثبت شدند: USDT حدود `-0.308069 USDT` و IRT حدود `-157333.57 TOMAN`.
- آخرین تصمیم Paper برابر `no_candidate / no_eligible_paper_candidate` بود.

**نتیجهٔ Tabdeal:** دادهٔ محلی رو به جلو جمع شده، اما استراتژی واجد شرایط نیست؛ فیلترهای spread/depth/after-cost نباید برای ساختن سیگنال شل شوند.

## اولویت‌های بعدی

1. **Mofid local data recovery:** منبع/مسیر TSETMC را از نظر دسترسی واقعی runner، identity mapping، timestamp، session و ذخیره‌سازی در D1 بررسی و بعد از چند چرخهٔ تازه، سلامت را تأیید کن.
2. **Shared-context freshness:** freshness بازارهای باز را از بازارهای بسته جدا ارزیابی کن؛ هیچ‌گاه قیمت بسته را برای پرکردن حداقل تعداد quote تازه معتبر فرض نکن.
3. **Comparable evidence contract:** گزارش واحدی با venue، نماد بومی، quote unit، timestamp، هزینه، کیفیت و reason codes بساز؛ ledgerهای دو venue همچنان مستقل بمانند.
4. **Strategy qualification:** فقط استراتژی از پیش‌ثبت‌شده با after-cost OOS دست‌نخورده، sample کافی، confidence interval و forward Paper پایدار می‌تواند درخواست ارتقا بدهد.
5. **Order lifecycle:** پیش از هر live review، هر آداپتور جداگانه باید create/read/reconcile, partial fill, cancel/replace, timeout ambiguity, restart recovery, pre-open validation و kill-switch را اثبات کند.

هیچ ارتقای خودکاری از Research به Paper یا Live وجود ندارد. موفقیت CI، Cron یا جمع‌آوری داده به معنی سودآوری یا مجوز معامله نیست.
