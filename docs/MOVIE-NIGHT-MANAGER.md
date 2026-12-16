# Movie Night Manager

نظامان مستقلان فوق Movie Night Review الحالي:

1. **Member Movie Suggestions** — الأعضاء يقترحون أفلامًا في قناة مخصصة.
2. **Custom Movie Voting** — المسؤول ينشئ تصويتًا ويُدخل أسماء الأفلام يدويًا من Dashboard.

> لا يوجد أي ارتباط تلقائي بين الاقتراحات والتصويت: اقتراح العضو لا يُصبح خيار تصويت، ولا يؤدي قبوله إلى بدء تصويت. جدول خيارات التصويت لا يُربط بجدول الاقتراحات (`suggestion_id` يبقى `NULL` دائمًا).

## 1. الملفات

| الملف | الوظيفة |
| --- | --- |
| `src/movieNightManager/types.ts` | الأنواع المشتركة. |
| `src/movieNightManager/logic.ts` | المنطق النقي: التطبيع، التحقق، دوران الفئات، النسب، كشف التعادل، حساب زاوية العجلة، التحقق من الإعدادات. |
| `src/movieNightManager/config.ts` | الإعدادات الافتراضية + قراءة/حفظ `movie_manager_config` في جدول `settings` الحالي. |
| `src/movieNightManager/database.ts` | Migrations آمنة + استعلامات الاقتراحات والتصويت والمسودات والتعادل والسجل. |
| `src/movieNightManager/categories.ts` | دوران الفئات عند بدء جلسة حقيقية. |
| `src/movieNightManager/suggestions.ts` | زر الاقتراح في DM، Modal بخانتين + تنبيه الحضور، Embed الاقتراح، أزرار الإدارة، معاينات Dashboard. |
| `src/movieNightManager/poll.ts` | إنشاء التصويت، الأزرار، التصويت السري، الإغلاق، النتائج، العجلة في Discord، الاستعادة بعد إعادة التشغيل. |
| `src/movieNightManager/roulette.ts` | رسم العجلة على السيرفر (`@napi-rs/canvas`) وتوليد GIF متحرك (`gifenc`). |
| `src/movieNightManager/engine.ts` | التفاعلات + فحص المواعيد الدوري + الاستعادة عند الإقلاع. |
| `src/movieNightManager/dashboard.ts` | مسارات Dashboard و Playground ورفع الصور. |
| `src/movieNightManager/index.ts` | نقطة دخول الموديول. |
| `public/app.js` | صفحة **Movie Night Manager** كاملة داخل الـ SPA الحالي. |
| `public/index.html` | رابط القسم في الشريط الجانبي. |
| `public/styles.css` | أنماط الواجهة الجديدة. |
| `scripts/test-movie-night.ts` | اختبارات المنطق النقي + توليد GIF فعلي. |
| `scripts/test-movie-night-db.ts` | اختبارات قاعدة البيانات على libsql محلي. |
| `scripts/test-movie-night-api.ts` | اختبارات مسارات Dashboard الفعلية عبر Express. |

## 2. قاعدة البيانات (Turso الحالية)

Migrations في `initMovieManagerDatabase()`: `CREATE TABLE IF NOT EXISTS` + `PRAGMA table_info` قبل أي `ALTER TABLE`، لذا هي آمنة وقابلة لإعادة التشغيل.

- `movie_categories` — الفئات وأسماؤها ومفاتيح إيموجياتها وألوانها وترتيبها.
- `movie_category_state` — الفئة الحالية والقادمة + التتابع التلقائي (`guild_id`).
- `movie_session_categories` — فئة كل جلسة (تمنع التقدم المزدوج).
- `movie_suggestions` — الاقتراحات: Guild، User، Movie Name، Category، Reason، الحالة، رسالة القناة، Created At.
- `movie_polls` — التصويتات المنشورة: الحالة، البداية والنهاية، الفائز، رسائل الإعلان والنتائج، رتب المنشن، وتصميم التصويت (`design_json`).
- `movie_poll_options` — الخيارات اليدوية: الاسم، السنة، الإيموجي، الصورة، عدد الأصوات النهائي.
- `movie_votes` — صوت واحد لكل عضو لكل تصويت (`PRIMARY KEY (poll_id, user_id)`).
- `movie_vote_changes` — سجل تغييرات الأصوات.
- `movie_tie_events` — الأفلام المتعادلة، الفائز، القيمة العشوائية، وحالة الرسوم المتحركة.
- `movie_poll_events` — `UNIQUE(poll_id, event_type)` لضمان إعلان النتائج مرة واحدة.
- `movie_poll_drafts` — مسودات تصويتات متعددة غير منشورة.

جميع الجداول مرتبطة بـ `guild_id`، ولا تُحذف بيانات الفعاليات القديمة.

## 3. الاقتراحات (مستقلة عن التصويت)

بعد إتمام العضو لتقييمه في DM يظهر زر `🎬 اقترح فيلم السهرة القادم (الفئة القادمة)` بجانب زر «عرض تقييمي» في نفس صف الأزرار.

- **Modal بخانتين فقط**: `Movie Name` (إجباري) و`Why This Movie?` (إجباري، متعدد الأسطر).
- اسم الفئة القادمة يُرفق تلقائيًا ولا يكتبه العضو.
- **تنبيه الحضور** يظهر أعلى الـ Modal كـ TextDisplay، ويمكن تعديله أو تعطيله من Dashboard. هو تنبيه توضيحي فقط؛ البوت لا يضمن حضور أحد.
- الاقتراح يُحفظ في قاعدة البيانات ثم يُرسل كـ **Embed** إلى القناة المخصصة:
  - عنوان ووصف وحقول قابلة للتخصيص بالكامل من Text Customizer.
  - منشن العضو الحقيقي `<@USER_ID>` داخل الـ Embed مع `allowedMentions` آمنة (لا منشن خارج الـ Embed إلا إذا فُعّل صراحة).
  - Thumbnail = صورة العضو أو صورة مخصصة، وMain Image مستقل.
  - Footer + Footer Icon، ولون Embed (لون الفئة عند تفعيله).
  - أزرار إدارية: قبول / رفض / Pending / حذف.
- منع تكرار نفس الفيلم من نفس العضو في نفس الدورة دائمًا، ومنع التكرار بين الأعضاء اختياري.
- حد أقصى للاقتراحات لكل عضو لكل دورة.

## 4. التصويت المخصص (مستقل تمامًا)

- يُنشأ من **Dashboard → Poll Builder** فقط، بأسماء أفلام يكتبها المسؤول.
- لكل خيار: اسم، سنة اختيارية، إيموجي، وصورة اختيارية.
- إعادة ترتيب الخيارات بالسحب والإفلات، حذف، تعديل.
- حفظ كمسودات متعددة أو نشر فورًا.
- التصميم: رقم الخيار في مربع صغير يسارًا، اسم الفيلم والسنة يمينًا، صورة عند توفرها، وزر لكل خيار.
- **سرية كاملة**: لا أعداد ولا نسب ولا أشرطة ولا متصدر ولا هوية مصوتين أثناء التصويت، لا في Discord ولا في Dashboard.
- صوت واحد لكل عضو، مع إمكانية التغيير قبل الإغلاق (حسب الإعداد)، وتأكيد Ephemeral فقط.
- التحقق من `closes_at` قبل كل تفاعل + حارس SQL داخل معاملة الحفظ.
- إغلاق تلقائي عبر مؤقت + فحص كل دقيقة + استعادة المواعيد بعد إعادة التشغيل.
- عند الإغلاق: أعداد ونسب وأشرطة لكل الأفلام، إبراز الفائز، أو **No Votes Received**.
- منشن رتبة البدء عند النشر، ورتبة النتائج عند الإغلاق، مرة واحدة فقط.
- المدة: 1/3/6/12/24/48 ساعة أو مدة مخصصة، مع Discord Timestamps.

## 5. عجلة الحظ (Movie Roulette)

- تُكتشف جميع الأفلام المتعادلة في المركز الأول (فيلمان أو أكثر).
- الفائز يُحدد في الباكند بـ `crypto.randomInt` ويُحفظ في قاعدة البيانات **قبل** عرض الحركة.
- تُرسم العجلة بألوان الهوية وتُولَّد كـ **GIF متحرك** بحركة تباطؤ تنتهي عند الفائز المحفوظ.
- الاختبار الآلي يتحقق هندسيًا من تطابق الإطار الأخير مع الفائز، ومن تطابق قاعدة البيانات.
- لا يمكن تغيير النتيجة بعد بدء الاختيار.

### قيود Discord الحقيقية

- لا يمكن تشغيل واجهة HTML تفاعلية داخل رسالة Discord، ولا تشغيل صوت تلقائيًا. مفتاح **Spin Sound** يشغّل الصوت في معاينة Dashboard (Web Audio) ويضيف مؤشر 🔊 في رسالة Discord.
- Components V2 لا يدعم أيقونات Author/Footer داخل Discord. حقول `Author Icon` و`Footer Icon` تظهر في معاينة Dashboard فقط.
- أزرار Discord لا تقبل HEX مخصصًا؛ الأنماط الرسمية فقط (Primary/Secondary/Success/Danger). ألوان الـ Container وDashboard قابلة للتخصيص.

## 6. Dashboard

**Movie Night Manager** بستة تبويبات:

- **الاقتراحات**: القناة، قناة الاختبار، الحد الأقصى، التكرار، النمط، تنبيه الحضور، صورة العضو، ألوان وصور الاقتراح، النصوص والإيموجيات، وإدارة الاقتراحات.
- **الفئات**: الترتيب، الأسماء، الإيموجيات، الألوان، الفئة الحالية/القادمة، التتابع التلقائي، معاينة نص الزر.
- **التصويت**: إعدادات التصويت العامة + **Custom Poll Builder** (خيارات يدوية، تصميم كامل، معاينة، حفظ مسودة، بدء التصويت) + المسودات + **Movie Results**.
- **عجلة الحظ**: التفعيل، التلقائي، الثيم، الألوان، المؤشر، المدة، الإطارات، اللفات، الـ easing، الصوت، ونصوص الفائز.
- **السجل**: الفعاليات السابقة، نتائج التصويت، المشاركون (مخفيون أثناء التصويت المفتوح)، الفائز، نتيجة العجلة، وأحداث التعادل.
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

المحاكاة لا ترسل منشن رتب حقيقيًا ولا تنشر تصويتًا عامًا ولا تلمس بيانات الإنتاج، ما عدا **Test Suggestion Submission** الذي يرسل رسالة اختبارية واضحة إلى قناة الاختبار، و**Test Movie Roulette** الذي يحفظ حدث تعادل اختباريًا مع `is_test = 1`.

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
npm run test:movie-night        # 85 tests (logic + real GIF render)
npm run test:movie-night-db     # 47 tests (local libsql migrations + queries)
npm run test:movie-night-api    # 49 tests (real Express dashboard routes)
```

كلها تعمل محليًا دون الاتصال بـ Discord أو Turso الإنتاجي.

### ما لا يمكن اختباره آليًا هنا

تفاعلات Discord الحية (أزرار DM، Modal، إرسال الرسائل) تحتاج تشغيل البوت على السيرفر. تم التحقق من المنطق وقاعدة البيانات وواجهات Dashboard فعليًا (بما في ذلك اختبار الواجهة في متصفح حقيقي)، ولم يُدَّعَ نجاح اختبارات Discord الحية.

## 9. التشغيل

1. `npm install`
2. `npm run build`
3. شغّل البوت: `npm start` (ستُنشأ الجداول تلقائيًا عند الإقلاع).
4. Dashboard → **Movie Night Manager** → اضبط القنوات والرتب → **Save Changes**.
5. ابدأ جلسة Movie Night كالمعتاد؛ بعد التقييم يظهر زر الاقتراح في DM.
6. راجع الاقتراحات، ثم افتح تبويب التصويت وابنِ تصويتًا جديدًا يدويًا (أضف الأفلام، صمّم الرسالة، ثم **Start Voting**).
