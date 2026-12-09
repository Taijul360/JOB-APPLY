import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import type { EducationEntry, ExperienceEntry } from '../shared/validation';

export interface PdfRegistrationInput {
  applicationCode: string;
  bankNameEn: string;
  bankNameBn: string;
  subdomain: string;
  jobTitleEn: string;
  jobCode: string;
  deadlineDate: string;
  contactWindowEn: string;
  fullName: string;
  fatherName?: string;
  motherName?: string;
  dob: string;
  nid: string;
  mobile: string;
  email: string;
  district?: string;
  presentAddress?: string;
  paymentMethod?: string;
  trxId?: string;
  paymentStatus: string;
  examSeatPlan?: string | null;
  submittedAt: string;
  education: EducationEntry[];
  experience: ExperienceEntry[];
  photoDataUri?: string | null;
  signatureDataUri?: string | null;
  statusUrl: string;
}

function isWinAnsiSafe(str: string): boolean {
  return /^[\x20-\x7E\r\n]*$/.test(str);
}

async function renderUnicodeBlockPng(
  text: string,
  fontSizePx = 22,
  color = '#0B1F3A',
  maxWidth = 700
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (typeof document === 'undefined' || !text.trim()) return null;
  const canvas = document.createElement('canvas');
  canvas.width = maxWidth;
  canvas.height = Math.ceil(fontSizePx * 1.8);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = `600 ${fontSizePx}px "Noto Sans Bengali", "DM Sans", sans-serif`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, canvas.height / 2, maxWidth - 10);
  const dataUrl = canvas.toDataURL('image/png');
  const res = await fetch(dataUrl);
  const buf = await res.arrayBuffer();
  return {
    bytes: new Uint8Array(buf),
    width: canvas.width / 2,
    height: canvas.height / 2,
  };
}

function dataUriToBytes(dataUri: string): { mime: string; bytes: Uint8Array } | null {
  try {
    const match = dataUri.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    const mime = match[1];
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return { mime, bytes };
  } catch {
    return null;
  }
}

export async function generateRegistrationPdf(input: PdfRegistrationInput): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const navy = rgb(0.043, 0.122, 0.227); // #0B1F3A
  const teal = rgb(0.055, 0.624, 0.557); // #0E9F8E
  const muted = rgb(0.36, 0.42, 0.5);
  const border = rgb(0.85, 0.88, 0.92);
  const white = rgb(1, 1, 1);

  // Header Banner
  page.drawRectangle({
    x: 0,
    y: height - 96,
    width,
    height: 96,
    color: navy,
  });

  page.drawText(input.bankNameEn.toUpperCase(), {
    x: 40,
    y: height - 42,
    size: 16,
    font: fontBold,
    color: white,
  });

  page.drawText(`OFFICIAL APPLICANT REGISTRATION CARD  |  ${input.subdomain}`, {
    x: 40,
    y: height - 64,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.75, 0.85, 0.95),
  });

  // Application ID Box
  page.drawRectangle({
    x: 40,
    y: height - 156,
    width: 375,
    height: 46,
    color: rgb(0.95, 0.97, 0.99),
    borderColor: border,
    borderWidth: 1,
  });

  page.drawText('APPLICATION ID', {
    x: 52,
    y: height - 127,
    size: 8,
    font: fontBold,
    color: muted,
  });

  page.drawText(input.applicationCode, {
    x: 52,
    y: height - 146,
    size: 16,
    font: fontMono,
    color: teal,
  });

  page.drawText(`Circular: ${input.jobCode}`, {
    x: 245,
    y: height - 128,
    size: 8.5,
    font: fontBold,
    color: navy,
  });

  page.drawText(`Deadline: ${input.deadlineDate}`, {
    x: 245,
    y: height - 145,
    size: 8.5,
    font: fontRegular,
    color: muted,
  });

  // Embed Applicant Photo (top right)
  const photoBoxX = width - 155;
  const photoBoxY = height - 235;
  page.drawRectangle({
    x: photoBoxX,
    y: photoBoxY,
    width: 115,
    height: 125,
    borderColor: border,
    borderWidth: 1,
    color: rgb(0.98, 0.98, 0.99),
  });

  if (input.photoDataUri) {
    const parsed = dataUriToBytes(input.photoDataUri);
    if (parsed) {
      try {
        const img =
          parsed.mime === 'image/png'
            ? await pdfDoc.embedPng(parsed.bytes)
            : await pdfDoc.embedJpg(parsed.bytes);
        page.drawImage(img, {
          x: photoBoxX + 4,
          y: photoBoxY + 4,
          width: 107,
          height: 117,
        });
      } catch {
        page.drawText('APPLICANT PHOTO', {
          x: photoBoxX + 18,
          y: photoBoxY + 60,
          size: 8,
          font: fontRegular,
          color: muted,
        });
      }
    }
  } else {
    page.drawText('PHOTO ON FILE', {
      x: photoBoxX + 24,
      y: photoBoxY + 60,
      size: 8,
      font: fontRegular,
      color: muted,
    });
  }

  // Embed Applicant Signature directly under Photo box
  const sigBoxX = width - 155;
  const sigBoxY = height - 292;
  page.drawRectangle({
    x: sigBoxX,
    y: sigBoxY,
    width: 115,
    height: 46,
    borderColor: border,
    borderWidth: 1,
    color: white,
  });

  if (input.signatureDataUri) {
    const parsedSig = dataUriToBytes(input.signatureDataUri);
    if (parsedSig) {
      try {
        const sigImg =
          parsedSig.mime === 'image/png'
            ? await pdfDoc.embedPng(parsedSig.bytes)
            : await pdfDoc.embedJpg(parsedSig.bytes);
        page.drawImage(sigImg, {
          x: sigBoxX + 6,
          y: sigBoxY + 12,
          width: 103,
          height: 28,
        });
      } catch {
        // ignore unsupported signature format
      }
    }
  }
  page.drawText('APPLICANT SIGNATURE', {
    x: sigBoxX + 14,
    y: sigBoxY + 3,
    size: 6.5,
    font: fontBold,
    color: muted,
  });

  let cursorY = height - 184;

  const drawSafeText = async (label: string, value: string, x = 40, maxTextW = 260) => {
    page.drawText(label, {
      x,
      y: cursorY,
      size: 8.5,
      font: fontBold,
      color: muted,
    });
    const val = value || '—';
    if (isWinAnsiSafe(val)) {
      page.drawText(val.slice(0, 68), {
        x: x + 125,
        y: cursorY,
        size: 9.5,
        font: fontRegular,
        color: navy,
      });
    } else {
      const rendered = await renderUnicodeBlockPng(val, 20, '#0B1F3A', maxTextW * 2);
      if (rendered) {
        const png = await pdfDoc.embedPng(rendered.bytes);
        page.drawImage(png, {
          x: x + 125,
          y: cursorY - 5,
          width: rendered.width,
          height: rendered.height,
        });
      }
    }
    cursorY -= 20;
  };

  await drawSafeText('Applied Position:', input.jobTitleEn);
  await drawSafeText('Full Name:', input.fullName);
  if (input.fatherName) await drawSafeText("Father's Name:", input.fatherName);
  if (input.motherName) await drawSafeText("Mother's Name:", input.motherName);
  await drawSafeText('Date of Birth:', input.dob);
  await drawSafeText('National ID (NID):', input.nid);
  await drawSafeText('Mobile Number:', input.mobile);
  await drawSafeText('Email Address:', input.email);
  if (input.district) await drawSafeText('Home District:', input.district);
  if (input.presentAddress) await drawSafeText('Present Address:', input.presentAddress);

  cursorY = Math.min(cursorY, height - 305) - 6;
  page.drawLine({
    start: { x: 40, y: cursorY },
    end: { x: width - 40, y: cursorY },
    thickness: 0.75,
    color: border,
  });
  cursorY -= 20;

  // Education summary
  page.drawText('ACADEMIC CREDENTIALS', {
    x: 40,
    y: cursorY,
    size: 9.5,
    font: fontBold,
    color: teal,
  });
  cursorY -= 17;

  for (const edu of input.education.slice(0, 3)) {
    const line = `${edu.degree} — ${edu.institution} (${edu.passingYear}) | ${edu.result}`;
    if (isWinAnsiSafe(line)) {
      page.drawText(line.slice(0, 92), {
        x: 40,
        y: cursorY,
        size: 9.5,
        font: fontRegular,
        color: navy,
      });
    } else {
      const rendered = await renderUnicodeBlockPng(line, 19, '#0B1F3A', 980);
      if (rendered) {
        const png = await pdfDoc.embedPng(rendered.bytes);
        page.drawImage(png, {
          x: 40,
          y: cursorY - 5,
          width: rendered.width,
          height: rendered.height,
        });
      }
    }
    cursorY -= 17;
  }

  if (input.experience.length > 0) {
    cursorY -= 6;
    page.drawText('PROFESSIONAL EXPERIENCE', {
      x: 40,
      y: cursorY,
      size: 9.5,
      font: fontBold,
      color: teal,
    });
    cursorY -= 17;

    for (const exp of input.experience.slice(0, 2)) {
      const line = `${exp.designation} at ${exp.organization} (${exp.startDate} - ${exp.endDate || 'Present'})`;
      if (isWinAnsiSafe(line)) {
        page.drawText(line.slice(0, 92), {
          x: 40,
          y: cursorY,
          size: 9.5,
          font: fontRegular,
          color: navy,
        });
      } else {
        const rendered = await renderUnicodeBlockPng(line, 19, '#0B1F3A', 980);
        if (rendered) {
          const png = await pdfDoc.embedPng(rendered.bytes);
          page.drawImage(png, {
            x: 40,
            y: cursorY - 5,
            width: rendered.width,
            height: rendered.height,
          });
        }
      }
      cursorY -= 17;
    }
  }

  cursorY -= 10;
  page.drawLine({
    start: { x: 40, y: cursorY },
    end: { x: width - 40, y: cursorY },
    thickness: 0.75,
    color: border,
  });
  cursorY -= 20;

  // Payment & Verification Section + QR Code
  page.drawText('FEE VERIFICATION & EXAM SEAT PLAN', {
    x: 40,
    y: cursorY,
    size: 9.5,
    font: fontBold,
    color: teal,
  });
  cursorY -= 18;

  await drawSafeText('Payment Gateway:', input.paymentMethod || '—', 40, 260);
  await drawSafeText('Transaction ID:', input.trxId || '—', 40, 260);
  await drawSafeText('Payment Status:', input.paymentStatus.toUpperCase(), 40, 260);
  await drawSafeText('Submitted Timestamp:', input.submittedAt, 40, 260);

  if (input.examSeatPlan) {
    await drawSafeText('Exam Seat Plan:', input.examSeatPlan, 40, 260);
  }

  // QR Code at bottom right
  try {
    const qrDataUrl = await QRCode.toDataURL(input.statusUrl, {
      margin: 1,
      width: 200,
      color: { dark: '#0B1F3A', light: '#FFFFFF' },
    });
    const parsedQr = dataUriToBytes(qrDataUrl);
    if (parsedQr) {
      const qrImg = await pdfDoc.embedPng(parsedQr.bytes);
      page.drawImage(qrImg, {
        x: width - 135,
        y: 72,
        width: 95,
        height: 95,
      });
      page.drawText('Scan to verify status', {
        x: width - 134,
        y: 58,
        size: 8,
        font: fontRegular,
        color: muted,
      });
    }
  } catch {
    // ignore QR render errors
  }

  // Footer Notice
  page.drawRectangle({
    x: 40,
    y: 44,
    width: width - 190,
    height: 46,
    color: rgb(0.95, 0.97, 0.99),
    borderColor: border,
    borderWidth: 1,
  });
  page.drawText('Contact Window:', {
    x: 50,
    y: 74,
    size: 8,
    font: fontBold,
    color: navy,
  });
  page.drawText(input.contactWindowEn.slice(0, 75), {
    x: 50,
    y: 58,
    size: 8,
    font: fontRegular,
    color: muted,
  });

  return pdfDoc.save();
}
