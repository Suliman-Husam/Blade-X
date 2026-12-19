# Movie Night Manager

نظامان مستقلان فوق Movie Night Review الحالي:

1. **Member Movie Suggestions** — اقتراحات الأعضاء داخل Forum Channel مخصص.
2. **Custom Movie Voting** — المسؤول ينشئ التصويت ويُدخل أسماء الأفلام يدويًا من Dashboard.

> لا يوجد أي ارتباط تلقائي بين الاقتراحات والتصويت: اقتراح العضو لا يُصبح خيار تصويت، ولا يؤدي قبوله إلى بدء تصويت. `suggestion_id` في خيارات التصويت يبقى `NULL` دائمًا.

## 1. الملفات

| الملف | الوظيفة |
| --- | --- |
| `src/movieNightManager/types.ts` | الأنواع المشتركة. |
| `src/movieNightManager/logic.ts` | المنطق النقي: التطبيع، التحقق، دوران الفئات، النسب، شريط الإيموجيات، كشف التعادل، حساب زاوية العجلة، التحقق من الإعدادات. |
| `src/movieNightManager/config.ts` | الإعدادات الافتراضية + حفظ `movie_manager_config` في جدول `settings`. |
| `src/movieNightManager/database.ts` | Migrations آمنة + استعلامات الاقتراحات والتصويت والمسودات وأقسام الـ Forum والتعادل والسجل. |
| `src/movieNightManager/categories.ts` | دوران الفئات عند بدء جلسة حقيقية. |
| `src/movieNightManager/suggestions.ts` | Forum sections، اللوحة السفلية، Modal بخانتين + تنبيه الحضور، Embed الاقتراح، زر DM، المعاينات. |
| `src/movieNightManager/poll.ts` | إنشاء التصويت، الأزرار، التصويت السري، الإغلاق، النتائج، العجلة، الصورة الختامية، الاستعادة بعد إعادة التشغيل. |
| `src/movieNightManager/roulette.ts` | رسم العجلة (`@napi-rs/canvas`) وتوليد GIF متحرك (`gifenc`). |
| `src/movieNightManager/engine.ts` | التفاعلات + فحص المواعيد + الاستعادة عند الإقلاع. |
| `src/movieNightManager/dashboard.ts` | مسارات Dashboard و Playground ورفع الصور. |
| `src/movieNightManager/index.ts` | نقطة دخول الموديول. |
| `public/app.js` | صفحة **Movie Night Manager** داخل الـ SPA الحالي. |
| `public/index.html` | رابط القسم في الشريط الجانبي. |
| `public/styles.css` | أنماط الواجهة. |
| `scripts/test-movie-night.ts` | اختبارات المنطق النقي + توليد GIF فعلي. |
| `scripts/test-movie-night-db.ts` | اختبارات قاعدة البيانات على libsql محلي. |
| `scripts/test-movie-night-api.ts` | اختبارات مسارات Dashboard الفعلية عبر Express. |

## 2. قاعدة البيانات (Turso الحالية)

Migrations في `initMovieManagerDatabase()`: `CREATE TABLE IF NOT EXISTS` + `PRAGMA table_info` قبل أي `ALTER TABLE`، آمنة وقابلة لإعادة التشغيل.

- `movie_categories` — الفئات: الاسم، مفتاح الإيموجي، اللون، صورة خلفية القسم (`banner_url`)، الترتيب، التفعيل.
- `movie_category_state` — الفئة الحالية والقادمة + التتابع التلقائي (`guild_id`).
- `movie_session_categories` — فئة كل جلسة (تمنع التقدم المزدوج).
- `movie_suggestions` — الاقتراحات: Guild، User، Movie Name، Category، Reason، الحالة، رسالة القسم، Created At.
- `movie_forum_sections` — أقسام الـ Forum: `category_id`, `thread_id`, `starter_message_id`, `panel_message_id`.
- `movie_polls` — التصويتات المنشورة: الحالة، البداية والنهاية، الفائز، رسائل الإعلان والنتائج، رتب المنشن، تصميم التصويت (`design_json`).
- `movie_poll_options` — الخيارات اليدوية: الاسم، السنة، الإيموجي، الصورة، الأصوات النهائية.
- `movie_votes` — صوت واحد لكل عضو لكل تصويت (`PRIMARY KEY (poll_id, user_id)`).
- `movie_vote_changes` — سجل تغييرات الأصوات.
- `movie_tie_events` — الأفلام المتعادلة، الفائز، القيمة العشوائية، حالة الرسوم المتحركة.
- `movie_poll_events` — `UNIQUE(poll_id, event_type)` لضمان إعلان النتائج مرة واحدة.
- `movie_poll_drafts` — مسودات تصويتات متعددة غير منشورة.

كل الجداول مرتبطة بـ `guild_id`، ولا تُحذف بيانات الفعاليات القديمة.

## 3. الاقتراحات عبر الـ Forum

- Forum Channel واحد يحتوي **5 أقسام** (منشورات): Horror · Action · Comedy · Science Fiction · Adventure، لكل فئة وسم (tag) خاص.
- كل قسم يبدأ بـ**صورة مستقلة وحدها فقط** (من خانة `Section Backgrounds` الخاصة به) قبل أي شيء آخر، ثم Embed يوضح الفئة، ثم لوحة تحكم صغيرة بزر واحد: «اقترح فيلم السهرة» بعنوان وإيموجي يختلفان حسب الفئة.
- لكل قسم خانة رابط صورة خاصة به (5 خانات مستقلة) ويمكن رفع الصورة من Dashboard.
- **اللوحة Sticky في الأسفل**: بعد كل اقتراح تُحذف اللوحة القديمة وتُرسل لوحة جديدة في آخر القسم، مع قائمة انتظار لكل فئة لمنع التكرار.
- عند الضغط على الزر يظهر Modal بخانتين فقط:
  1. **Movie Name** (إجباري).
  2. **Why This Movie?** (إجباري، متعدد الأسطر).
- تنبيه الحضور يظهر أعلى الـ Modal كـ TextDisplay ويمكن تعديله أو تعطيله بالكامل من Dashboard.
- الاقتراح يُحفظ في قاعدة البيانات ثم يُنشر داخل القسم نفسه كـ Embed:
  - عنوان بإيموجي الفئة، منشن صامت للعضو (`allowedMentions: parse []`), صورة العضو كـ Thumbnail، اسم الفيلم، سبب الاقتراح، والفوتر.
  - كل النصوص قابلة للتخصيص من Text Customizer، والإيموجيات من Emoji Manager، ولون الـ Embed يُضبط مباشرة من Dashboard (لا يتأثر بلون الفئة).
- **Cooldown لكل عضو في القسم الواحد** (قابل للتخصيص بالدقائق، 0 = معطّل): عند المحاولة أثناء الانتظار تظهر رسالة بالوقت المتبقي وعداد Discord نسبي `:R` يتحدث تلقائيًا.
- كل قسم له **صورة خلفية مستقلة** (`Section Backgrounds` — 5 خانات في Dashboard) تظهر في منشور القسم داخل الـ Forum.
- منع تكرار نفس الفيلم من نفس العضو في نفس الدورة دائمًا، ومنع التكرار بين الأعضاء اختياري.
- إدارة الاقتراحات من Dashboard (قبول/رفض/Pending/حذف) مع حذف رسالة Discord عند الحذف.
- زر اقتراح الفيلم في DM يفتح نفس الـ Modal لفئة السهرة القادمة.

### إعداد الـ Forum

Dashboard → Movie Night Manager → تبويب الاقتراحات:

1. اختر **Forum Channel**.
2. اضغط **Create / Refresh Forum Sections** (ينشئ الأقسام والوسوم واللوحات).
3. يمكن **Re-send Panel** لأي قسم لإعادة تثبيت اللوحة في الأسفل.

## 4. التصويت المخصص (مستقل تمامًا)

- يُنشأ من **Dashboard → Poll Builder** فقط بأسماء أفلام يكتبها المسؤول.
- لكل خيار: اسم، سنة اختيارية، إيموجي، صورة اختيارية.
- إعادة ترتيب بالسحب والإفلات، حذف، تعديل، وحفظ كمسودات متعددة أو نشر فوري.
- التصميم: إيموجي الخيار ثم اسم الفيلم والسنة، صورة عند توفرها، وزر لكل خيار (إيموجي فقط).
- **سرية كاملة**: لا أعداد ولا نسب ولا أشرطة ولا متصدر ولا هوية مصوتين أثناء التصويت، لا في Discord ولا في Dashboard.
- صوت واحد لكل عضو، مع إمكانية التغيير قبل الإغلاق (حسب الإعداد)، وتأكيد Ephemeral فقط.
- التحقق من `closes_at` قبل كل تفاعل + حارس SQL داخل معاملة الحفظ.
- إغلاق تلقائي عبر مؤقت + فحص كل دقيقة + استعادة المواعيد بعد إعادة التشغيل.
- عند الإغلاق: أعداد ونسب وأشرطة لكل الأفلام، وإبراز الفائز بـ 🏆 داخل سطر النتيجة، أو **No Votes Received**.
- شريط النتائج = **6 إيموجيات مخصصة** (يسار + 4 منتصف + يمين) تُدار من Emoji Manager، ومحاط بـ LTR Isolate كي لا يقلبه النص العربي.
- منشن رتبة البدء في رسالة منفصلة عند النشر، ورتبة النتائج عند الإغلاق، مرة واحدة فقط.
- رسالة الفائز: Embed بلون **#FFFFFF** (بدون Timestamp)، والمنشن حقيقي عبر `allowedMentions`.
- **Closing Image URL**: صورة ختامية تُرسل تلقائيًا بعد آخر رسالة في التصويت، مرة واحدة فقط.
- المدة: 1/3/6/12/24/48 ساعة أو مخصصة، مع Discord Timestamps.

## 5. عجلة الحظ (Movie Roulette)

- تُكتشف جميع الأفلام المتعادلة في المركز الأول (فيلمان أو أكثر).
- الفائز يُحدد في الباكند بـ `crypto.randomInt` ويُحفظ في قاعدة البيانات **قبل** عرض الحركة.
- تُرسم العجلة بألوان الهوية وتُولَّد كـ **GIF متحرك** بحركة تباطؤ تنتهي عند الفائز المحفوظ.
- لا تُرسل رسالة نتيجة منفصلة بعد الدوران؛ الـ GIF نفسه ينتهي عند الفائز، والنتيجة تظهر في نتائج التصويت.
- الاختبار الآلي يتحقق هندسيًا من تطابق الإطار الأخير مع الفائز ومن تطابق قاعدة البيانات.

### قيود Discord الحقيقية

- لا يمكن تشغيل واجهة HTML تفاعلية داخل رسالة Discord، ولا تشغيل صوت تلقائيًا. مفتاح **Spin Sound** يشغّل الصوت في معاينة Dashboard ويضيف مؤشر 🔊.
- Components V2 لا يدعم أيقونات Author/Footer داخل Discord؛ الحقول تظهر في معاينة Dashboard فقط.
- أزرار Discord لا تقبل HEX مخصصًا؛ الأنماط الرسمية فقط (Primary/Secondary/Success/Danger).

## 6. Dashboard

**Movie Night Manager** بستة تبويبات:

- **الاقتراحات**: قناة الـ Forum، قناة الاختبار، أقسام الـ Forum، الحد الأقصى، التكرار، النمط، تنبيه الحضور، صورة العضو، الصور والألوان، النصوص والإيموجيات، وإدارة الاقتراحات.
- **الفئات**: الترتيب، الأسماء، الإيموجيات، الألوان، الفئة الحالية/القادمة، التتابع التلقائي، معاينة نص الزر.
- **التصويت**: **Custom Poll Builder** في الأعلى (خيارات يدوية، تصميم، معاينة، مسودة، بدء التصويت) ثم المسودات والنتائج ثم الإعدادات العامة (منها Closing Image URL).
- **عجلة الحظ**: التفعيل، التلقائي، الثيم، الألوان، المؤشر، المدة، الإطارات، اللفات، الـ easing، الصوت، نص الفائز.
- **السجل**: الفعاليات السابقة، النتائج، المشاركون (مخفيون أثناء التصويت المفتوح)، الفائز، نتيجة العجلة، وأحداث التعادل.
- **Playground**: 14 اختبارًا فعليًا.

### Playground Actions

1. Preview Suggestion DM
2. Preview Suggestion Embed
3. Test Suggestion Submission
4. Preview Attendance Notice
5. Test Category Rotation
6. Preview Poll
7. Simulate Vote
8. Simulate Vote Change
9. Simulate Poll Expiration
10. Preview Hidden Results
11. Preview Final Results
12. Simulate Tie (فيلمان و3 أفلام)
13. Test Movie Roulette
14. Test Save & Reload

المحاكاة لا ترسل منشن رتب حقيقيًا ولا تنشر تصويتًا عامًا ولا تلمس بيانات الإنتاج، ما عدا **Test Suggestion Submission** (رسالة اختبارية واضحة إلى قناة الاختبار) و**Test Movie Roulette** (حدث تعادل اختباري بـ `is_test = 1`).

### نظام الحفظ

- زر **Save Changes** يحفظ في طلب واحد: إعدادات JSON + النصوص + الإيموجيات + الألوان + الفئات وحالتها.
- الحفظ عبر `dbClient.batch(..., 'write')` (معاملة ذرية) ثم إعادة تحميل الـ caches.
- مؤشر **Unsaved Changes**، تأكيد عند المغادرة، **Restore Saved Settings**، حالات Loading/Success/Error، ومنع الحفظ المتعارض (409).
- كل القيم تُقرأ من قاعدة البيانات عند فتح الصفحة أو تحديثها.

## 7. النصوص والإيموجيات والألوان

- النصوص الجديدة كلها في `TEXT_REGISTRY` وتُقرأ عبر `getText()`.
- الإيموجيات الجديدة في `DEFAULT_EMOJIS` وتُقرأ عبر `getEmoji()`.
- الألوان في `COLOR_REGISTRY` وتُقرأ عبر `getColor()`.
- لا يوجد مصدر ثانٍ: Dashboard يكتب في نفس جداول Text Customizer وEmoji Manager.

## 8. الاختبارات

```bash
npm run build
npm run test:movie-night        # 94 tests (logic + 6-slot emoji bar + real GIF render)
npm run test:movie-night-db     # 52 tests (local libsql migrations + queries + forum sections)
npm run test:movie-night-api    # 53 tests (real Express dashboard routes)
```

كلها تعمل محليًا دون الاتصال بـ Discord أو Turso الإنتاجي.

### ما لا يمكن اختباره آليًا هنا

تفاعلات Discord الحية (أزرار الـ Forum، Modal، إنشاء أقسام الـ Forum، إرسال الرسائل) تحتاج تشغيل البوت على السيرفر. تم التحقق من المنطق وقاعدة البيانات وواجهات Dashboard فعليًا (بما في ذلك اختبار الواجهة في متصفح حقيقي)، ولم يُدَّعَ نجاح اختبارات Discord الحية.

## 9. التشغيل

1. `npm install`
2. `npm run build`
3. شغّل البوت: `npm start` (ستُنشأ الجداول تلقائيًا عند الإقلاع).
4. Dashboard → **Movie Night Manager** → اضبط الـ Forum والقنوات والرتب → **Save Changes**.
5. اضغط **Create / Refresh Forum Sections** لإنشاء الأقسام الخمسة ولوحاتها.
6. ابدأ جلسة Movie Night كالمعتاد.
7. لإنشاء تصويت: تبويب التصويت → أضف الأفلام يدويًا → **Start Voting**.
