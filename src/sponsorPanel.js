// A parent-facing form for submitting sponsor creatives. Every submission stays
// pending until a reviewer approves it in the sponsor dashboard.

import { el, sheet, toast } from './ui.js';
import {
  MAX_SPONSOR_MEDIA_BYTES,
  sponsorAdsReady,
  submitSponsorAd
} from './sponsorAds.js';

const toLatin = (text) => String(text)
  .replace(/[۰-۹]/g, (digit) => digit.charCodeAt(0) - 1776)
  .replace(/[٠-٩]/g, (digit) => digit.charCodeAt(0) - 1632)
  .replace(/[^0-9]/g, '');

function makeQuestion() {
  const a = 7 + Math.floor(Math.random() * 5);
  const b = 6 + Math.floor(Math.random() * 5);
  const c = 13 + Math.floor(Math.random() * 11);
  return { text: `${a} × ${b} + ${c} = ؟`, answer: a * b + c };
}

function field(label, control) {
  const row = el('label', 'rk-sponsor-field');
  row.append(el('span', 'rk-sponsor-label', label), control);
  return row;
}

export function openSponsorPortal() {
  let previewUrl = '';
  const tray = sheet({
    title: 'اسپانسری بازی',
    onClose: () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    }
  });
  tray.body.classList.add('rk-club-body', 'rk-sponsor-body');

  const intro = el('p', 'rk-sponsor-intro',
    'برای دیده‌شدن برندت، تصویر، بنر، GIF یا ویدئو بفرست. تبلیغ‌ها پس از بررسی و تأیید، به‌صورت تصادفی کنار تبلیغ خود بازی نمایش داده می‌شوند.');
  const rates = el('ul', 'rk-sponsor-rates');
  rates.append(
    el('li', '', 'قیمت‌های شروع (ماه اول آزمایشی): بنر صفحه خانه ۲۰۰٬۰۰۰ تومان در ماه'),
    el('li', '', 'تبلیغ تمام‌صفحه بین مراحل: ۵۰۰٬۰۰۰ تومان در ماه'),
    el('li', '', 'ویدیوی جایزه‌دار: ۱۵۰٬۰۰۰ تومان در ماه آزمایشی، با سقف ۶٬۰۰۰ تماشای کامل')
  );
  const setup = el('p', 'rk-sponsor-status', sponsorAdsReady()
    ? 'سامانه آماده است. هر تبلیغ پیش از نمایش برای کودکان بررسی می‌شود.'
    : 'بارگذاری ابری هنوز راه‌اندازی نشده؛ اطلاعات اتصال در راهنمای راه‌اندازی اسپانسرهاست. می‌توانی فرم و پیش‌نمایش را ببینی.');

  const sponsorName = el('input', 'rk-sponsor-input');
  sponsorName.type = 'text';
  sponsorName.maxLength = 60;
  sponsorName.autocomplete = 'organization';
  sponsorName.placeholder = 'مثلاً فروشگاه توپ طلایی';
  sponsorName.setAttribute('aria-label', 'نام برند یا اسپانسر');

  const title = el('input', 'rk-sponsor-input');
  title.type = 'text';
  title.maxLength = 90;
  title.placeholder = 'عنوان کوتاه تبلیغ';
  title.setAttribute('aria-label', 'عنوان تبلیغ');

  const message = el('textarea', 'rk-sponsor-input rk-sponsor-message');
  message.maxLength = 180;
  message.rows = 3;
  message.placeholder = 'یک توضیح کوتاه دربارهٔ برند یا محصول';
  message.setAttribute('aria-label', 'توضیح تبلیغ');

  const file = el('input', 'rk-sponsor-file-hidden');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
  file.setAttribute('aria-label', 'انتخاب تصویر یا ویدئوی تبلیغ');
  const fileButton = el('button', 'rk-secondary rk-sponsor-file-button', 'انتخاب فایل');
  fileButton.type = 'button';
  const fileName = el('span', 'rk-sponsor-file-name', 'فایلی انتخاب نشده است');
  const fileRow = el('div', 'rk-sponsor-file-row');
  fileRow.append(fileButton, fileName, file);
  fileButton.addEventListener('click', () => file.click());
  const preview = el('div', 'rk-sponsor-preview', 'پیش‌نمایش فایل پس از انتخاب اینجا دیده می‌شود');
  let selectedFile = null;

  file.addEventListener('change', () => {
    selectedFile = file.files?.[0] || null;
    fileName.textContent = selectedFile ? selectedFile.name : 'فایلی انتخاب نشده است';
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    preview.replaceChildren();
    if (!selectedFile) {
      preview.textContent = 'پیش‌نمایش فایل پس از انتخاب اینجا دیده می‌شود';
      return;
    }
    const validType = file.accept.split(',').includes(selectedFile.type);
    if (!validType || selectedFile.size > MAX_SPONSOR_MEDIA_BYTES) {
      selectedFile = null;
      file.value = '';
      fileName.textContent = 'فایلی انتخاب نشده است';
      preview.textContent = 'نوع فایل پشتیبانی نمی‌شود یا حجم آن بیش از ۶ مگابایت است.';
      toast('فقط تصویر، GIF یا ویدئوی مجاز تا ۶ مگابایت انتخاب کن');
      return;
    }
    previewUrl = URL.createObjectURL(selectedFile);
    const media = selectedFile.type.startsWith('video/') ? el('video', 'rk-sponsor-preview-media') : el('img', 'rk-sponsor-preview-media');
    media.src = previewUrl;
    media.alt = selectedFile.name;
    if (media.tagName === 'VIDEO') {
      media.controls = true;
      media.muted = true;
      media.playsInline = true;
    }
    preview.appendChild(media);
  });

  let question = makeQuestion();
  const gateLabel = el('label', 'rk-sponsor-gate-label');
  const gateText = el('span', '', `تأیید والدین: ${question.text}`);
  const gateAnswer = el('input', 'rk-sponsor-input');
  gateAnswer.type = 'text';
  gateAnswer.inputMode = 'numeric';
  gateAnswer.autocomplete = 'off';
  gateAnswer.placeholder = 'پاسخ';
  gateAnswer.setAttribute('aria-label', 'پاسخ سؤال تأیید والدین');
  gateLabel.append(gateText, gateAnswer);

  const consentLabel = el('label', 'rk-sponsor-consent');
  const consent = el('input');
  consent.type = 'checkbox';
  const consentText = el('span', '', 'من والد/سرپرست یا نمایندهٔ مجاز این برند هستم و اجازهٔ استفاده از این فایل را دارم؛ محتوای آن برای کودکان مناسب است.');
  consentLabel.append(consent, consentText);

  const submit = el('button', 'rk-primary rk-sponsor-submit', 'ارسال برای بررسی');
  submit.type = 'button';
  submit.disabled = !sponsorAdsReady();
  const status = el('p', 'rk-sponsor-feedback', '');
  const form = el('div', 'rk-sponsor-form');
  form.append(
    intro,
    rates,
    setup,
    field('نام برند / اسپانسر', sponsorName),
    field('عنوان تبلیغ', title),
    field('توضیح کوتاه', message),
    field('بنر، عکس، GIF یا ویدئو · حداکثر ۶ مگابایت', fileRow),
    preview,
    el('p', 'rk-sponsor-note', 'فرمت‌های مجاز: JPG، PNG، WebP، GIF، MP4، WebM و MOV. متن آزاد یا پیوند بیرونی نمایش داده نمی‌شود تا محیط بازی برای کودکان امن بماند.'),
    gateLabel,
    consentLabel,
    submit,
    status
  );
  tray.body.appendChild(form);

  submit.addEventListener('click', async () => {
    if (!sponsorAdsReady()) {
      toast('سامانهٔ ابری اسپانسر هنوز راه‌اندازی نشده است');
      return;
    }
    if (sponsorName.value.trim().length < 2 || title.value.trim().length < 3 || !selectedFile) {
      toast('نام برند، عنوان و یک فایل تبلیغ را کامل کن');
      return;
    }
    if (!consent.checked) {
      toast('تأیید والدین یا نمایندهٔ برند لازم است');
      return;
    }
    if (toLatin(gateAnswer.value) !== String(question.answer)) {
      question = makeQuestion();
      gateText.textContent = `تأیید والدین: ${question.text}`;
      gateAnswer.value = '';
      toast('پاسخ درست نبود؛ والدین دوباره تلاش کنند');
      return;
    }

    submit.disabled = true;
    submit.textContent = 'در حال بارگذاری…';
    try {
      await submitSponsorAd({
        sponsorName: sponsorName.value,
        title: title.value,
        message: message.value,
        file: selectedFile
      });
      status.textContent = 'درخواست با موفقیت ثبت شد و تا پایان بررسی منتشر نمی‌شود.';
      submit.textContent = 'برای بررسی فرستاده شد';
      toast('تبلیغ برای بررسی فرستاده شد');
    } catch (error) {
      status.textContent = error.message || 'ارسال انجام نشد؛ اتصال اینترنت را بررسی کن.';
      submit.disabled = false;
      submit.textContent = 'ارسال برای بررسی';
      toast(status.textContent);
    }
  });
}
