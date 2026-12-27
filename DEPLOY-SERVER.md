# نشر خادم AMH العام ليعمل واتساب والمزامنة وربط جوجل على EXE وAPK

روابط `ais-pre-...` و`ais-dev-...` داخل AI Studio محمية ببوابة تحقق (`/__cookie_check.html`) ولا تسمح لتطبيقات الويندوز (EXE) والأندرويد (APK) بالاتصال المباشر.

تم تجهيز المشروع بملفات `Dockerfile` و`.dockerignore` و`render.yaml` لنشر الخادم (`server.ts`) مباشرة من GitHub والحصول على رابط عام دائم يبدأ بـ `https://` بدون أي بوابة حماية.

## الخطوة 1: ارفع المشروع إلى GitHub
اضغط زر **GitHub** في AI Studio لرفع التعديلات (بما فيها `Dockerfile` و`render.yaml`).

## الخطوة 2: انشر الخادم مجاناً في دقيقتين (Render)
1. افتح [render.com](https://render.com) وسجّل الدخول بحساب **GitHub**.
2. اضغط **New +** → **Blueprint**.
3. اختر مستودع **AMH** واضغط **Apply** (سيقرأ ملف `render.yaml` تلقائياً).
4. بعد انتهاء البناء ستحصل على رابط عام مثل:
   `https://amh-accounting-server.onrender.com`
5. افتح Firebase Console ← **Authentication → Settings → Authorized domains** وأضف نطاق خادمك الجديد (مثل `amh-accounting-server.onrender.com`) ليعمل تسجيل الدخول بحساب Google بدون خطأ `unauthorized-domain`.
6. *(اختياري)* أضف `GEMINI_API_KEY` في إعدادات Environment داخل Render لتفعيل مميزات الذكاء الاصطناعي.

*(البديل: يعمل نفس ملف `Dockerfile` مباشرة على **Railway** أو **Google Cloud Run**.)*

## الخطوة 3: اربط الرابط العام داخل EXE وAPK وGitHub
1. انسخ الرابط الجديد كاملاً مع `https://` (تأكد أنه **لا يحتوي** على `ais-pre-` ولا `ais-dev-`).
2. الصقه داخل خانة **«رابط الخادم العام المنشور»** في البرنامج (EXE أو APK) واضغط **«حفظ وتحديث الاتصال»** — سيعمل واتساب والمزامنة وربط جوجل فوراً بدون إعادة تثبيت.
3. لتثبيته تلقائياً في كل بناء مستقبلي على GitHub: افتح **Settings → Secrets and variables → Actions → Variables** وأضف متغيراً باسم `AMH_CLOUD_URL` وقيمته رابطك العام.
