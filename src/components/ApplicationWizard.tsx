import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { copy } from '../shared/i18n';
import type {
  ApplicationRecord,
  CustomFieldConfig,
  DocType,
  DocumentMeta,
  JobPost,
  Lang,
  PaymentChannel,
  Tenant,
} from '../shared/types';
import {
  type EducationEntry,
  type ExperienceEntry,
  isAcademicCertificateDocType,
  isReferenceLetterDocType,
  isSkillCertificateDocType,
  parseDocumentsJson,
  paymentSchema,
  step2Schema,
  step3Schema,
} from '../shared/validation';

interface ApplicationWizardProps {
  lang: Lang;
  tenant: Tenant;
  jobs: JobPost[];
  initialDraftToken: string | null;
  initialJobPostId?: number;
  onCancelToPortal: () => void;
  onSubmittedSuccess: (successToken: string) => void;
}

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const stepSlideVariants = {
  enter: (direction: number) => ({
    x: direction >= 0 ? 44 : -44,
    opacity: 0,
    scale: 0.992,
  }),
  center: {
    x: 0,
    opacity: 1,
    scale: 1,
    transition: {
      duration: 0.24,
      ease: [0.16, 1, 0.3, 1] as const,
    },
  },
  exit: (direction: number) => ({
    x: direction >= 0 ? -44 : 44,
    opacity: 0,
    scale: 0.992,
    transition: {
      duration: 0.15,
      ease: [0.4, 0, 1, 1] as const,
    },
  }),
};

export const ApplicationWizard: React.FC<ApplicationWizardProps> = ({
  lang,
  tenant,
  jobs,
  initialDraftToken,
  initialJobPostId,
  onCancelToPortal,
  onSubmittedSuccess,
}) => {
  const t = copy[lang];
  const [draftToken, setDraftToken] = useState<string | null>(initialDraftToken);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastSavedText, setLastSavedText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const [step, setStep] = useState<number>(1);
  const [direction, setDirection] = useState<number>(1);
  const [maxStepReached, setMaxStepReached] = useState<number>(1);
  const [idleLocked, setIdleLocked] = useState(false);

  // Step 1
  const [jobPostId, setJobPostId] = useState<number>(initialJobPostId || jobs[0]?.id || 0);

  // Step 2
  const [fullName, setFullName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [dob, setDob] = useState('');
  const [nid, setNid] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [district, setDistrict] = useState('');
  const [presentAddress, setPresentAddress] = useState('');
  const [expectedSalary, setExpectedSalary] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [captcha, setCaptcha] = useState<{
    captchaId: string;
    questionBn: string;
    questionEn: string;
  } | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');

  // Step 3
  const [education, setEducation] = useState<EducationEntry[]>([
    { id: 'edu-1', degree: '', institution: '', subject: '', passingYear: '', result: '' },
  ]);
  const [experience, setExperience] = useState<ExperienceEntry[]>([]);

  // Step 4 (Documents + Skills)
  const [docs, setDocs] = useState<Record<string, DocumentMeta>>({});
  const [docPreviews, setDocPreviews] = useState<Record<string, string>>({});
  const [skills, setSkills] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState('');
  const [savingSkills, setSavingSkills] = useState(false);
  const [previewDocModal, setPreviewDocModal] = useState<{
    label: string;
    mimeType: string;
    dataUri: string;
    fileName: string;
  } | null>(null);
  const [uploadingType, setUploadingType] = useState<string | null>(null);

  // Step 5
  const [paymentMethod, setPaymentMethod] = useState<string>('');
  const [senderNumber, setSenderNumber] = useState('');
  const [trxId, setTrxId] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<string>('unpaid');

  // Step 6
  const [declarationAccepted, setDeclarationAccepted] = useState(false);

  const idleTimerRef = useRef<number | null>(null);

  let customFields: CustomFieldConfig = {
    requireFatherName: true,
    requireMotherName: true,
    requireAddress: true,
    showExpectedSalary: false,
    requireExperience: false,
  };
  try {
    customFields = JSON.parse(tenant.customFieldsJson);
  } catch {
    // use defaults
  }

  let paymentChannels: PaymentChannel[] = [];
  try {
    paymentChannels = (JSON.parse(tenant.paymentConfigJson) as PaymentChannel[]).filter(
      (c) => c.isActive !== false
    );
  } catch {
    paymentChannels = [];
  }

  const refreshCaptcha = useCallback(async () => {
    try {
      const res = await fetch('/api/captcha');
      if (res.ok) {
        const data = await res.json();
        setCaptcha(data);
        setCaptchaAnswer('');
      }
    } catch {
      // ignore
    }
  }, []);

  // 30-Minute Idle Timeout monitor
  useEffect(() => {
    const resetIdleTimer = () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => {
        setIdleLocked(true);
      }, IDLE_TIMEOUT_MS);
    };

    const events = ['mousemove', 'keydown', 'click', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, resetIdleTimer, { passive: true }));
    resetIdleTimer();

    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      events.forEach((ev) => window.removeEventListener(ev, resetIdleTimer));
    };
  }, []);

  const defaultJobIdRef = useRef<number>(jobs[0]?.id || 0);
  useEffect(() => {
    if (jobs[0]?.id) defaultJobIdRef.current = jobs[0].id;
  }, [jobs]);

  // Load explicit draft (OTP resume or browser refresh) or initialize a brand-new Step 1 draft
  useEffect(() => {
    let cancelled = false;
    const resetBlankWizardState = (chosenJobId: number) => {
      setJobPostId(chosenJobId);
      setFullName('');
      setFatherName('');
      setMotherName('');
      setDob('');
      setNid('');
      setMobile('');
      setEmail('');
      setDistrict('');
      setPresentAddress('');
      setExpectedSalary('');
      setHoneypot('');
      setCaptchaAnswer('');
      setEducation([
        { id: `edu-${Date.now()}`, degree: '', institution: '', subject: '', passingYear: '', result: '' },
      ]);
      setExperience([]);
      setDocs({});
      setDocPreviews({});
      setSkills([]);
      setSkillInput('');
      setPaymentMethod('');
      setSenderNumber('');
      setTrxId('');
      setPaymentStatus('unpaid');
      setDeclarationAccepted(false);
      setIdleLocked(false);
      setStep(1);
      setMaxStepReached(1);
      setLastSavedText('');
    };

    async function init() {
      setLoading(true);
      setErrorMsg(null);
      const chosenJobId = initialJobPostId || defaultJobIdRef.current || 0;
      const storedKey = `bankjob_draft_${tenant.slug}`;

      try {
        await refreshCaptcha();

        if (initialDraftToken) {
          const res = await fetch(`/api/applications/draft/${initialDraftToken}`);
          if (res.ok) {
            const data = await res.json();
            const app: ApplicationRecord = data.application;
            if (!cancelled && app && app.tenantId === tenant.id && !app.successToken) {
              setDraftToken(app.draftToken);
              localStorage.setItem(storedKey, app.draftToken);
              if (app.jobPostId) setJobPostId(app.jobPostId);
              setFullName(app.fullName || '');
              setFatherName(app.fatherName || '');
              setMotherName(app.motherName || '');
              setDob(app.dob || '');
              setNid(app.nid || '');
              setMobile(app.mobile || '');
              setEmail(app.email || '');
              setDistrict(app.district || '');
              setPresentAddress(app.presentAddress || '');
              setExpectedSalary(app.expectedSalary || '');
              if (app.educationJson) {
                const parsedEdu = JSON.parse(app.educationJson);
                if (Array.isArray(parsedEdu) && parsedEdu.length > 0) setEducation(parsedEdu);
              }
              if (app.experienceJson) {
                const parsedExp = JSON.parse(app.experienceJson);
                if (Array.isArray(parsedExp)) setExperience(parsedExp);
              }
              const docMap: Record<string, DocumentMeta> = {};
              const previewMap: Record<string, string> = {};
              for (const d of data.documents || []) {
                docMap[d.docType] = d;
                if (typeof d.dataUri === 'string' && d.dataUri) {
                  previewMap[d.docType] = d.dataUri;
                }
              }
              setDocs(docMap);
              setDocPreviews(previewMap);
              setSkills(parseDocumentsJson(app.documentsJson).skills);
              if (app.paymentMethod) setPaymentMethod(app.paymentMethod);
              setSenderNumber(app.senderNumber || '');
              setTrxId(app.trxId || '');
              setPaymentStatus(app.paymentStatus || 'unpaid');

              // Enforce server-authoritative step lock: Step 6 cannot open unless paymentStatus is verifying/approved
              const safeMax =
                app.paymentStatus === 'verifying' || app.paymentStatus === 'approved'
                  ? app.maxStepReached
                  : Math.min(app.maxStepReached, 5);
              setMaxStepReached(safeMax);
              setStep(Math.min(app.currentStep, safeMax));
              if (data.idleExpired) setIdleLocked(true);
              setLoading(false);
              return;
            }
          }
          // Explicit draft token was invalid or already submitted — clear and start fresh
          localStorage.removeItem(storedKey);
        } else {
          // Clicking "Start Application" / "Apply for This Position" must ALWAYS begin a clean Step 1 draft
          localStorage.removeItem(storedKey);
        }

        if (!cancelled) {
          resetBlankWizardState(chosenJobId);
        }

        // Start a fresh draft on server
        const startRes = await fetch('/api/applications/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantSlug: tenant.slug,
            jobPostId: chosenJobId || undefined,
          }),
        });
        const startData = await startRes.json();
        if (!startRes.ok) throw new Error(startData.error || 'Could not start draft');
        if (!cancelled) {
          setDraftToken(startData.draftToken);
          localStorage.setItem(storedKey, startData.draftToken);
          if (startData.application?.jobPostId) {
            setJobPostId(startData.application.jobPostId);
          }
          const initStep = startData.application?.currentStep || 1;
          setStep(initStep);
          setMaxStepReached(initStep);
          // Sync browser URL to this fresh draft so refreshing mid-application keeps progress,
          // while navigating back and clicking Start Application starts fresh again.
          const querySuffix = chosenJobId ? `?job=${chosenJobId}` : '';
          window.history.replaceState({}, '', `/j/${tenant.slug}/apply/${startData.draftToken}${querySuffix}`);
        }
      } catch (err: any) {
        if (!cancelled) setErrorMsg(err.message || 'Failed to initialize wizard');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [tenant.slug, tenant.id, initialDraftToken, initialJobPostId, refreshCaptcha]);

  const transitionToStep = (target: number) => {
    setDirection(target >= step ? 1 : -1);
    setStep(target);
    setLiveAnnouncement(`${t.stepLabel} ${target} ${t.of} 6`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goToStep = (target: number) => {
    setErrorMsg(null);
    if (target === 6 && paymentStatus !== 'verifying' && paymentStatus !== 'approved') {
      setErrorMsg(t.paymentLockInfo);
      return;
    }
    if (target <= maxStepReached) {
      transitionToStep(target);
    }
  };

  const handleSaveStep1 = async () => {
    if (!draftToken) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/applications/${draftToken}/step/1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobPostId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save position');
      setMaxStepReached((prev) => Math.max(prev, 2));
      transitionToStep(2);
      setLastSavedText(t.autoSaved);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStep2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftToken || !captcha) return;
    setErrorMsg(null);

    const payload = {
      fullName,
      fatherName,
      motherName,
      dob,
      nid,
      mobile,
      email,
      district,
      presentAddress,
      expectedSalary,
      captchaId: captcha.captchaId,
      captchaAnswer,
      website_url: honeypot,
    };

    const parsed = step2Schema.safeParse(payload);
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Validation error');
      return;
    }
    if (customFields.requireFatherName && !fatherName.trim()) {
      setErrorMsg(lang === 'bn' ? 'পিতার নাম আবশ্যক' : "Father's name is required");
      return;
    }
    if (customFields.requireMotherName && !motherName.trim()) {
      setErrorMsg(lang === 'bn' ? 'মাতার নাম আবশ্যক' : "Mother's name is required");
      return;
    }
    if (customFields.requireAddress && !presentAddress.trim()) {
      setErrorMsg(lang === 'bn' ? 'বর্তমান ঠিকানা আবশ্যক' : 'Present address is required');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${draftToken}/step/2`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.field === 'captchaAnswer') refreshCaptcha();
        throw new Error(data.error || 'Failed to save personal details');
      }
      setMaxStepReached((prev) => Math.max(prev, 3));
      transitionToStep(3);
      setLastSavedText(t.autoSaved);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStep3 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftToken) return;
    setErrorMsg(null);

    if (customFields.requireExperience && experience.length === 0) {
      setErrorMsg(
        lang === 'bn'
          ? 'এই পদের জন্য কমপক্ষে ১টি কর্মঅভিজ্ঞতা যোগ করুন।'
          : 'At least 1 work experience entry is required for this circular.'
      );
      return;
    }

    const parsed = step3Schema.safeParse({ education, experience });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check education/experience fields');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${draftToken}/step/3`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ education, experience }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save academic records');
      setMaxStepReached((prev) => Math.max(prev, 4));
      transitionToStep(4);
      setLastSavedText(t.autoSaved);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const optimizeImageForUpload = async (
    file: File,
    mimeType: string,
    docType: string
  ): Promise<{ base64Data: string; mimeType: string; previewUri: string }> => {
    const readRaw = () =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });

    const isRasterImage =
      mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp';
    // Skip canvas work for PDFs and already-compact images (<= 140 KB)
    if (!isRasterImage || file.size <= 140 * 1024) {
      const dataUri = await readRaw();
      const base64Data = dataUri.includes(',') ? dataUri.split(',')[1] || '' : dataUri;
      return { base64Data, mimeType, previewUri: dataUri };
    }

    try {
      const objectUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode failed'));
          el.src = objectUrl;
        });

        const maxDim = docType === 'photo' || docType === 'signature' ? 900 : 1500;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No 2d canvas');

        // Fill white background for transparent PNG/WebP converted to JPEG
        const outMime = docType === 'signature' && mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        if (outMime === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetW, targetH);
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const compressedUri = canvas.toDataURL(outMime, outMime === 'image/jpeg' ? 0.82 : undefined);
        const compressedB64 = compressedUri.includes(',')
          ? compressedUri.split(',')[1] || ''
          : compressedUri;

        if (compressedB64.length > 16 && compressedB64.length * 0.75 < file.size) {
          return { base64Data: compressedB64, mimeType: outMime, previewUri: compressedUri };
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      // fallback to raw read if browser canvas optimization fails
    }

    const rawUri = await readRaw();
    const rawB64 = rawUri.includes(',') ? rawUri.split(',')[1] || '' : rawUri;
    return { base64Data: rawB64, mimeType, previewUri: rawUri };
  };

  const uploadSingleDocAsync = async (docType: DocType | string, file: File): Promise<boolean> => {
    if (!draftToken) return false;
    setErrorMsg(null);

    const isImgOnly = docType === 'photo' || docType === 'signature';
    const allowed = isImgOnly
      ? ['image/jpeg', 'image/png', 'image/webp']
      : ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

    const rawMime = String(file.type || '').toLowerCase();
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const resolvedMime =
      rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime ||
          (ext === 'jpg' || ext === 'jpeg'
            ? 'image/jpeg'
            : ext === 'png'
            ? 'image/png'
            : ext === 'webp'
            ? 'image/webp'
            : ext === 'pdf'
            ? 'application/pdf'
            : '');

    if (!allowed.includes(resolvedMime)) {
      setErrorMsg(
        isImgOnly
          ? `${docType === 'photo' ? 'Passport photo' : 'Signature'} must be JPG, PNG, or WebP.`
          : 'Document must be JPG, PNG, WebP, or PDF.'
      );
      return false;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg(lang === 'bn' ? 'ফাইলের সাইজ সর্বোচ্চ ২ MB হতে হবে।' : 'File size must not exceed 2 MB.');
      return false;
    }

    setUploadingType(docType);
    try {
      const prepared = await optimizeImageForUpload(file, resolvedMime, docType);
      const res = await fetch(`/api/applications/${draftToken}/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docType,
          fileName: file.name,
          mimeType: prepared.mimeType,
          base64Data: prepared.base64Data,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      setDocs((prev) => ({ ...prev, [docType]: data.document }));
      setDocPreviews((prev) => ({
        ...prev,
        [docType]: data.document?.dataUri || prepared.previewUri,
      }));
      setLastSavedText(t.autoSaved);
      return true;
    } catch (err: any) {
      setErrorMsg(err.message);
      return false;
    } finally {
      setUploadingType((curr) => (curr === docType ? null : curr));
    }
  };

  const handleUploadDoc = (docType: DocType | string, file: File) => {
    void uploadSingleDocAsync(docType, file);
  };

  const getNextIndexedDocType = (
    prefix: 'certificate' | 'skill_certificate' | 'reference_letter',
    takenKeys: Set<string>
  ): string => {
    if (prefix === 'certificate' && !takenKeys.has('certificate')) {
      return 'certificate';
    }
    if (prefix === 'reference_letter' && !takenKeys.has('reference_letter')) {
      return 'reference_letter';
    }
    let idx = prefix === 'skill_certificate' ? 1 : 2;
    while (takenKeys.has(`${prefix}_${idx}`) && idx < 40) {
      idx += 1;
    }
    return `${prefix}_${idx}`;
  };

  const handleUploadMultiFiles = async (
    prefix: 'certificate' | 'skill_certificate' | 'reference_letter',
    fileList: FileList | null
  ) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 10);
    const taken = new Set(Object.keys(docs));
    const jobs = files.map((file) => {
      const nextKey = getNextIndexedDocType(prefix, taken);
      taken.add(nextKey);
      return uploadSingleDocAsync(nextKey, file);
    });
    await Promise.all(jobs);
  };

  const handleDeleteDoc = async (docType: string) => {
    if (!draftToken) return;
    setErrorMsg(null);
    setUploadingType(docType);
    try {
      const res = await fetch(
        `/api/applications/${draftToken}/documents/${encodeURIComponent(docType)}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to remove document');
      setDocs((prev) => {
        const next = { ...prev };
        delete next[docType];
        return next;
      });
      setDocPreviews((prev) => {
        const next = { ...prev };
        delete next[docType];
        return next;
      });
      setLastSavedText(t.autoSaved);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setUploadingType(null);
    }
  };

  const persistSkills = async (nextSkills: string[]) => {
    setSkills(nextSkills);
    if (!draftToken) return;
    setSavingSkills(true);
    try {
      const res = await fetch(`/api/applications/${draftToken}/skills`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skills: nextSkills }),
      });
      if (res.ok) {
        setLastSavedText(t.autoSaved);
      }
    } catch {
      // will also sync on step 4 save
    } finally {
      setSavingSkills(false);
    }
  };

  const handleAddSkill = (raw: string) => {
    const clean = raw.trim().slice(0, 80);
    if (!clean) return;
    if (skills.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      setSkillInput('');
      return;
    }
    if (skills.length >= 30) return;
    setSkillInput('');
    void persistSkills([...skills, clean]);
  };

  const handleRemoveSkill = (target: string) => {
    void persistSkills(skills.filter((s) => s !== target));
  };

  const handleSaveStep4 = async () => {
    if (!draftToken) return;
    setErrorMsg(null);

    const docList = Object.values(docs);
    const missingLabels: string[] = [];
    if (!docs.photo) missingLabels.push(lang === 'bn' ? 'পাসপোর্ট ছবি' : 'Passport Photo');
    if (!docs.signature) missingLabels.push(lang === 'bn' ? 'স্বাক্ষর' : 'Signature');
    if (!(docs.nid_front && docs.nid_back) && !docs.nid) {
      if (!docs.nid_front) missingLabels.push(lang === 'bn' ? 'NID সামনের অংশ' : 'NID Front Side');
      if (!docs.nid_back) missingLabels.push(lang === 'bn' ? 'NID পেছনের অংশ' : 'NID Back Side');
    }
    if (!docs.cv) missingLabels.push(lang === 'bn' ? 'CV / জীবনবৃত্তান্ত' : 'CV / Resume');
    if (!docList.some((d) => isAcademicCertificateDocType(d.docType))) {
      missingLabels.push(lang === 'bn' ? 'শিক্ষাগত সনদপত্র' : 'Academic Certificate');
    }
    if (!docList.some((d) => isReferenceLetterDocType(d.docType))) {
      missingLabels.push(lang === 'bn' ? 'রেফারেন্স লেটার' : 'Reference Letter');
    }

    if (missingLabels.length > 0) {
      setErrorMsg(
        lang === 'bn'
          ? `পরবর্তী ধাপে যেতে অনুগ্রহ করে সকল আবশ্যিক ডকুমেন্ট আপলোড করুন: ${missingLabels.join(', ')}`
          : `Please upload all required documents before proceeding: ${missingLabels.join(', ')}`
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${draftToken}/step/4`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skills }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Please upload all required documents');
      setMaxStepReached((prev) => Math.max(prev, 5));
      transitionToStep(5);
      setLastSavedText(t.autoSaved);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const activeChannel =
    paymentChannels.find((c) => c.method === paymentMethod) || paymentChannels[0];

  const effectivePaymentMethod = activeChannel?.method || paymentMethod || 'bKash';

  const handleVerifyPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftToken) return;
    setErrorMsg(null);

    const parsed = paymentSchema.safeParse({
      paymentMethod: effectivePaymentMethod,
      senderNumber,
      trxId,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check payment details');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${draftToken}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Payment verification failed');
      setPaymentStatus(data.application.paymentStatus);
      setTrxId(data.application.trxId);
      setMaxStepReached(6);
      transitionToStep(6);
      setLastSavedText(t.autoSaved);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftToken) return;
    setErrorMsg(null);

    if (!declarationAccepted) {
      setErrorMsg(
        lang === 'bn'
          ? 'সাবমিট করার আগে ঘোষণা চেকবক্সে টিক দিন।'
          : 'Please accept the declaration checkbox before submitting.'
      );
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${draftToken}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ declarationAccepted: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Final submission failed');
      localStorage.removeItem(`bankjob_draft_${tenant.slug}`);
      onSubmittedSuccess(data.successToken);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  const selectedJob = jobs.find((j) => j.id === jobPostId) || jobs[0];

  const stepLabels = [t.step1, t.step2, t.step3, t.step4, t.step5, t.step6];

  if (loading) {
    return (
      <div className="mx-auto max-w-[920px] px-4 py-10 sm:px-6">
        <div className="card-surface animate-pulse space-y-5 p-8">
          <div className="h-6 w-1/3 rounded bg-[var(--surface-subtle)]" />
          <div className="h-12 w-full rounded bg-[var(--surface-subtle)]" />
          <div className="h-12 w-full rounded bg-[var(--surface-subtle)]" />
          <div className="h-12 w-2/3 rounded bg-[var(--surface-subtle)]" />
        </div>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-[960px] px-4 py-6 pb-24 sm:px-6 sm:pb-12">
        {/* Screen Reader Live Region */}
        <div className="sr-only" aria-live="polite">
          {liveAnnouncement}
        </div>

        {/* Header Strip */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onCancelToPortal}
            className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{lang === 'bn' ? tenant.nameBn : tenant.nameEn}</span>
          </button>

          <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
            <AnimatePresence mode="wait">
              {lastSavedText && (
                <motion.span
                  key={`${lastSavedText}-${maxStepReached}`}
                  initial={{ opacity: 0, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="flex items-center gap-1 font-medium text-[var(--status-success)]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {lastSavedText}
                </motion.span>
              )}
            </AnimatePresence>
            <span className="font-mono-tabular">
              {t.stepLabel} {step} {t.of} 6
            </span>
          </div>
        </div>

        {/* 6-Step Connected Progress Indicator */}
        <nav aria-label="Application Steps" className="card-surface mb-6 overflow-hidden p-3.5 sm:p-5">
          {/* Top Step Summary & Tabular Progress */}
          <div className="mb-3.5 flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-3">
            <div className="min-w-0 flex-1 overflow-hidden">
              <AnimatePresence mode="wait" custom={direction} initial={false}>
                <motion.div
                  key={step}
                  custom={direction}
                  initial={{ opacity: 0, y: direction >= 0 ? 6 : -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: direction >= 0 ? -6 : 6 }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="flex items-center gap-2 text-xs sm:text-sm"
                >
                  <span className="font-mono-tabular font-semibold text-[var(--brand-primary)]">
                    {t.stepLabel} {step} {t.of} 6
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="truncate font-bold text-[var(--text-primary)]">
                    {stepLabels[step - 1]}
                  </span>
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="flex shrink-0 items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="hidden sm:inline">
                {lang === 'bn' ? 'অগ্রগতি' : 'Progress'}
              </span>
              <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                {Math.round((step / 6) * 100)}%
              </span>
            </div>
          </div>

          {/* Desktop Connected Node Stepper */}
          <ol className="hidden sm:grid sm:grid-cols-6 sm:gap-1.5">
            {stepLabels.map((label, idx) => {
              const num = idx + 1;
              const isActive = step === num;
              const isCompleted = maxStepReached > num;
              const isUnlocked = num <= maxStepReached;
              const isLocked =
                num > maxStepReached ||
                (num === 6 && paymentStatus !== 'verifying' && paymentStatus !== 'approved');
              const isConnectorFilled = maxStepReached > num;

              return (
                <li key={num} className="relative">
                  {/* Connecting Progress Rail to Next Step */}
                  {num < 6 && (
                    <div
                      className="pointer-events-none absolute top-[23px] left-[calc(50%+18px)] right-[calc(-50%+18px)] z-0 h-[2px] overflow-hidden rounded-full bg-[var(--border-hairline)]"
                      aria-hidden="true"
                    >
                      <motion.div
                        className="h-full w-full origin-left rounded-full bg-[var(--status-success)]"
                        initial={false}
                        animate={{ scaleX: isConnectorFilled ? 1 : 0 }}
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      />
                    </div>
                  )}

                  <motion.button
                    type="button"
                    disabled={isLocked}
                    whileTap={!isLocked ? { scale: 0.97 } : undefined}
                    onClick={() => goToStep(num)}
                    className={`relative z-10 flex min-h-[68px] w-full flex-col items-center justify-start gap-1.5 rounded-[10px] px-2 pt-2.5 pb-2 text-center text-xs font-medium transition-colors duration-150 ${
                      isActive
                        ? 'text-white'
                        : isCompleted
                        ? 'text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                        : isUnlocked
                        ? 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                        : 'cursor-not-allowed text-[var(--text-muted)] opacity-55'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="wizard-active-step-pill"
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        className="absolute inset-0 rounded-[10px] bg-[var(--brand-navy)]"
                        aria-hidden="true"
                      />
                    )}

                    <span
                      className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold font-mono-tabular transition-colors duration-200 ${
                        isActive
                          ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                          : isCompleted
                          ? 'bg-[var(--status-success)] text-white'
                          : 'border border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-muted)]'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          key={`active-ring-${num}`}
                          initial={{ scale: 0.85, opacity: 0.65 }}
                          animate={{ scale: 1.45, opacity: 0 }}
                          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                          className="pointer-events-none absolute inset-0 rounded-lg border-2 border-[var(--brand-primary)]"
                          aria-hidden="true"
                        />
                      )}
                      {isCompleted && !isActive && (
                        <motion.span
                          key={`ring-${num}`}
                          initial={{ scale: 0.85, opacity: 0.7 }}
                          animate={{ scale: 1.45, opacity: 0 }}
                          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                          className="pointer-events-none absolute inset-0 rounded-lg border-2 border-[var(--status-success)]"
                          aria-hidden="true"
                        />
                      )}

                      {isLocked && num === 6 ? (
                        <Lock className="h-3.5 w-3.5" />
                      ) : isCompleted ? (
                        <motion.svg
                          key={`check-${num}`}
                          viewBox="0 0 16 16"
                          fill="none"
                          className="h-3.5 w-3.5"
                          initial={{ scale: 0.65, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={{ type: 'spring', stiffness: 440, damping: 24 }}
                          aria-hidden="true"
                        >
                          <motion.path
                            d="M3.5 8.5L6.5 11.5L12.5 4.5"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1], delay: 0.04 }}
                          />
                        </motion.svg>
                      ) : (
                        <motion.span
                          key={`num-${num}-${isActive}`}
                          initial={isActive ? { scale: 0.85 } : false}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 25 }}
                        >
                          {num}
                        </motion.span>
                      )}
                    </span>

                    <span className="relative z-10 w-full truncate leading-tight">{label}</span>
                  </motion.button>
                </li>
              );
            })}
          </ol>

          {/* Mobile Compact 3x2 Stepper */}
          <ol className="grid grid-cols-3 gap-1.5 sm:hidden">
            {stepLabels.map((label, idx) => {
              const num = idx + 1;
              const isActive = step === num;
              const isCompleted = maxStepReached > num;
              const isLocked =
                num > maxStepReached ||
                (num === 6 && paymentStatus !== 'verifying' && paymentStatus !== 'approved');

              return (
                <li key={num}>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => goToStep(num)}
                    className={`relative flex min-h-[44px] w-full items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-left text-[11px] font-medium transition-colors duration-150 ${
                      isActive
                        ? 'text-white'
                        : isCompleted
                        ? 'bg-[var(--surface-subtle)] text-[var(--text-primary)]'
                        : 'cursor-not-allowed text-[var(--text-muted)] opacity-60'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="wizard-active-step-pill-mobile"
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        className="absolute inset-0 rounded-[10px] bg-[var(--brand-navy)]"
                        aria-hidden="true"
                      />
                    )}
                    <span
                      className={`relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold font-mono-tabular ${
                        isActive
                          ? 'bg-[var(--brand-primary)] text-white'
                          : isCompleted
                          ? 'bg-[var(--status-success)] text-white'
                          : 'bg-[var(--border-hairline)] text-[var(--text-muted)]'
                      }`}
                    >
                      {isLocked && num === 6 ? (
                        <Lock className="h-2.5 w-2.5" />
                      ) : isCompleted ? (
                        <motion.svg
                          key={`mcheck-${num}`}
                          viewBox="0 0 16 16"
                          fill="none"
                          className="h-3 w-3"
                          initial={{ scale: 0.65, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={{ type: 'spring', stiffness: 440, damping: 24 }}
                          aria-hidden="true"
                        >
                          <motion.path
                            d="M3.5 8.5L6.5 11.5L12.5 4.5"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </motion.svg>
                      ) : (
                        num
                      )}
                    </span>
                    <span className="relative z-10 truncate">{label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          {/* Dual-Layer Animated Step Progress Track */}
          <div className="relative mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            {/* Furthest reached step memory bar */}
            <motion.div
              className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-[var(--brand-primary)]/25"
              initial={false}
              animate={{ scaleX: maxStepReached / 6 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            />
            {/* Active current step progress bar */}
            <motion.div
              className="absolute inset-y-0 left-0 w-full origin-left rounded-full bg-[var(--brand-primary)]"
              initial={false}
              animate={{ scaleX: step / 6 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            />
          </div>
        </nav>

        {/* Idle Timeout Lock Overlay */}
        {idleLocked && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="card-surface max-w-md p-6 text-center">
              <Lock className="mx-auto h-10 w-10 text-[var(--brand-primary)]" />
              <h3 className="mt-3 text-lg font-bold text-[var(--text-primary)]">{t.idleTitle}</h3>
              <p className="mt-2 text-sm text-[var(--text-secondary)]">{t.idleDesc}</p>
              <button
                type="button"
                onClick={async () => {
                  if (draftToken) {
                    await fetch(`/api/applications/${draftToken}/ping`, { method: 'POST' });
                  }
                  setIdleLocked(false);
                }}
                className="btn-primary mt-5 w-full px-5 text-sm"
              >
                {t.resumeSession}
              </button>
            </div>
          </div>
        )}

        {/* Animated Error Alert Banner */}
        <AnimatePresence>
          {errorMsg && (
            <motion.div
              key={errorMsg}
              role="alert"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="mb-5 flex items-start gap-3 rounded-xl border border-[var(--status-danger)]/30 bg-[var(--status-danger)]/5 p-4 text-sm text-[var(--status-danger)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p className="font-medium">{errorMsg}</p>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Step Card with Smooth Directional Slide Transitions */}
        <div className="card-surface overflow-hidden p-5 sm:p-8">
          <AnimatePresence mode="wait" custom={direction} initial={false}>
            <motion.div
              key={step}
              custom={direction}
              variants={stepSlideVariants}
              initial="enter"
              animate="center"
              exit="exit"
            >
              {/* STEP 1: Select Position */}
              {step === 1 && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.step1}</h2>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                {lang === 'bn'
                  ? 'আপনি কোন পদের জন্য আবেদন করতে চান তা নির্বাচন করুন।'
                  : 'Select the circular position you wish to apply for.'}
              </p>
            </div>

            <div className="space-y-3">
              {jobs.map((job) => {
                const selected = job.id === jobPostId;
                return (
                  <motion.label
                    key={job.id}
                    whileTap={{ scale: 0.995 }}
                    className={`flex cursor-pointer items-start gap-4 rounded-xl border p-4 transition-colors duration-150 ${
                      selected
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]/5'
                        : 'border-[var(--border-hairline)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="jobPostId"
                      checked={selected}
                      onChange={() => setJobPostId(job.id)}
                      className="mt-1 h-4 w-4 accent-[var(--brand-primary)]"
                    />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[var(--text-primary)]">
                          {lang === 'bn' ? job.titleBn : job.titleEn}
                        </span>
                        <span className="font-mono-tabular text-xs font-semibold text-[var(--brand-primary)]">
                          {job.code}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        {lang === 'bn' ? job.educationReqBn : job.educationReqEn} · {t.deadline}:{' '}
                        <span className="font-mono-tabular">{job.deadlineDate}</span>
                      </p>
                    </div>
                  </motion.label>
                );
              })}
            </div>

            <div className="hidden justify-end pt-2 sm:flex">
              <button
                type="button"
                disabled={saving || !jobPostId}
                onClick={handleSaveStep1}
                className="btn-primary inline-flex items-center gap-2 px-6 text-sm"
              >
                <span>{saving ? t.saving : t.saveNext}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Personal Information + Captcha + Honeypot */}
        {step === 2 && (
          <form id="step2-form" onSubmit={handleSaveStep2} className="space-y-5">
            <div>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.step2}</h2>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                {selectedJob ? (lang === 'bn' ? selectedJob.titleBn : selectedJob.titleEn) : ''}
              </p>
            </div>

            {/* Honeypot hidden field */}
            <div className="sr-only" aria-hidden="true">
              <label htmlFor="website_url">Website</label>
              <input
                id="website_url"
                name="website_url"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="floating-field sm:col-span-2">
                <input
                  id="fullName"
                  type="text"
                  required
                  placeholder=" "
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="floating-input"
                />
                <label htmlFor="fullName" className="floating-label">
                  {t.fullName} *
                </label>
              </div>

              {customFields.requireFatherName && (
                <div className="floating-field">
                  <input
                    id="fatherName"
                    type="text"
                    required
                    placeholder=" "
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    className="floating-input"
                  />
                  <label htmlFor="fatherName" className="floating-label">
                    {t.fatherName} *
                  </label>
                </div>
              )}

              {customFields.requireMotherName && (
                <div className="floating-field">
                  <input
                    id="motherName"
                    type="text"
                    required
                    placeholder=" "
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                    className="floating-input"
                  />
                  <label htmlFor="motherName" className="floating-label">
                    {t.motherName} *
                  </label>
                </div>
              )}

              <div className="floating-field">
                <input
                  id="dob"
                  type="date"
                  required
                  placeholder=" "
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="floating-input font-mono-tabular"
                />
                <label htmlFor="dob" className="floating-label">
                  {t.dob} *
                </label>
              </div>

              <div className="floating-field">
                <input
                  id="nid"
                  type="text"
                  required
                  placeholder=" "
                  value={nid}
                  onChange={(e) => setNid(e.target.value)}
                  className="floating-input font-mono-tabular"
                />
                <label htmlFor="nid" className="floating-label">
                  {t.nid} *
                </label>
              </div>

              <div className="floating-field">
                <input
                  id="mobile"
                  type="tel"
                  required
                  placeholder=" "
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  className="floating-input font-mono-tabular"
                />
                <label htmlFor="mobile" className="floating-label">
                  {t.mobile} *
                </label>
              </div>

              <div className="floating-field">
                <input
                  id="email"
                  type="email"
                  required
                  placeholder=" "
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="floating-input"
                />
                <label htmlFor="email" className="floating-label">
                  {t.email} *
                </label>
              </div>

              <div className="floating-field">
                <input
                  id="district"
                  type="text"
                  list="bd-districts-list"
                  required
                  placeholder=" "
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  className="floating-input"
                />
                <label htmlFor="district" className="floating-label">
                  {t.district} *
                </label>
                <datalist id="bd-districts-list">
                  {[
                    'Dhaka', 'Gazipur', 'Narayanganj', 'Chattogram', 'Cumilla', 'Sylhet',
                    'Rajshahi', 'Bogura', 'Khulna', 'Jashore', 'Barishal', 'Rangpur',
                    'Dinajpur', 'Mymensingh', 'Tangail', 'Narsingdi', 'Noakhali', 'Feni',
                    'Coxs Bazar', 'Pabna', 'Kushtia', 'Faridpur',
                  ].map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>

              {customFields.requireAddress && (
                <div className="floating-field sm:col-span-2">
                  <input
                    id="presentAddress"
                    type="text"
                    required
                    placeholder=" "
                    value={presentAddress}
                    onChange={(e) => setPresentAddress(e.target.value)}
                    className="floating-input"
                  />
                  <label htmlFor="presentAddress" className="floating-label">
                    {t.presentAddress} *
                  </label>
                </div>
              )}

              {customFields.showExpectedSalary && (
                <div className="floating-field sm:col-span-2">
                  <input
                    id="expectedSalary"
                    type="text"
                    placeholder=" "
                    value={expectedSalary}
                    onChange={(e) => setExpectedSalary(e.target.value)}
                    className="floating-input"
                  />
                  <label htmlFor="expectedSalary" className="floating-label">
                    {t.expectedSalary}
                  </label>
                </div>
              )}
            </div>

            {/* Security Captcha */}
            {captcha && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {t.securityCheck}
                  </span>
                  <button
                    type="button"
                    onClick={refreshCaptcha}
                    className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[var(--brand-primary)] hover:underline"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{t.refreshCaptcha}</span>
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-3">
                  <span className="rounded-lg bg-[var(--brand-navy)] px-3.5 py-2 font-mono-tabular text-sm font-bold text-white">
                    {lang === 'bn' ? captcha.questionBn : captcha.questionEn}
                  </span>
                  <input
                    type="text"
                    required
                    value={captchaAnswer}
                    onChange={(e) => setCaptchaAnswer(e.target.value)}
                    placeholder={t.captchaPlaceholder}
                    aria-label={t.securityCheck}
                    className="min-h-[44px] w-36 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-sm font-mono-tabular"
                  />
                </div>
              </div>
            )}

            <div className="hidden items-center justify-between pt-2 sm:flex">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm font-medium"
              >
                {t.back}
              </button>
              <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2 px-6 text-sm">
                <span>{saving ? t.saving : t.saveNext}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {/* STEP 3: Dynamic Education & Experience */}
        {step === 3 && (
          <form id="step3-form" onSubmit={handleSaveStep3} className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.step3}</h2>
            </div>

            {/* Education Repeatable List (All Academic Degrees) */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">
                    {t.educationSection} ({education.length})
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    {lang === 'bn'
                      ? 'এসএসসি, এইচএসসি, অনার্স/স্নাতক ও মাস্টার্স সহ আপনার সবগুলো শিক্ষাগত যোগ্যতা যোগ করুন।'
                      : 'Add all academic qualifications such as SSC, HSC/Diploma, Bachelor/Honours, and Master’s.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={education.length >= 20}
                  onClick={() =>
                    setEducation((prev) => [
                      ...prev,
                      {
                        id: `edu-${Date.now()}-${prev.length}`,
                        degree: '',
                        institution: '',
                        subject: '',
                        passingYear: '',
                        result: '',
                      },
                    ])
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--brand-primary)] bg-[var(--brand-primary)]/5 px-3 text-xs font-bold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/10 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.addEducation}</span>
                </button>
              </div>

              {/* Quick-add degree presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {lang === 'bn' ? 'দ্রুত যোগ করুন:' : 'Quick Add:'}
                </span>
                {[
                  { label: '+ SSC / Equivalent', value: 'SSC / Dakhil' },
                  { label: '+ HSC / Diploma', value: 'HSC / Alim / Diploma' },
                  { label: '+ Bachelor / Honours', value: 'Bachelor / BBA / B.Sc' },
                  { label: '+ Master’s / MBA', value: 'Master’s / MBA / M.Sc' },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={education.length >= 20}
                    onClick={() =>
                      setEducation((prev) => {
                        if (prev.length === 1 && !prev[0].degree && !prev[0].institution) {
                          return [{ ...prev[0], degree: preset.value }];
                        }
                        return [
                          ...prev,
                          {
                            id: `edu-${Date.now()}-${prev.length}`,
                            degree: preset.value,
                            institution: '',
                            subject: '',
                            passingYear: '',
                            result: '',
                          },
                        ];
                      })
                    }
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)] disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <AnimatePresence initial={false}>
                {education.map((entry, idx) => (
                  <motion.div
                    key={entry.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="space-y-3 rounded-xl border border-[var(--border-hairline)] p-4"
                  >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-muted)]">
                      {lang === 'bn' ? `ডিগ্রি #${idx + 1}` : `Qualification #${idx + 1}`}
                    </span>
                    {education.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setEducation((prev) => prev.filter((item) => item.id !== entry.id))
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[var(--status-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{t.remove}</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      placeholder={`${t.degree} (e.g. SSC, HSC, BBA, MBA) *`}
                      value={entry.degree}
                      onChange={(e) =>
                        setEducation((prev) =>
                          prev.map((it) =>
                            it.id === entry.id ? { ...it, degree: e.target.value } : it
                          )
                        )
                      }
                      className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                    />
                    <input
                      type="text"
                      required
                      placeholder={`${t.institution} *`}
                      value={entry.institution}
                      onChange={(e) =>
                        setEducation((prev) =>
                          prev.map((it) =>
                            it.id === entry.id ? { ...it, institution: e.target.value } : it
                          )
                        )
                      }
                      className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                    />
                    <input
                      type="text"
                      required
                      placeholder={`${t.subject} *`}
                      value={entry.subject}
                      onChange={(e) =>
                        setEducation((prev) =>
                          prev.map((it) =>
                            it.id === entry.id ? { ...it, subject: e.target.value } : it
                          )
                        )
                      }
                      className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        maxLength={4}
                        placeholder={`${t.passingYear} *`}
                        value={entry.passingYear}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((it) =>
                              it.id === entry.id ? { ...it, passingYear: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm font-mono-tabular"
                      />
                      <input
                        type="text"
                        required
                        placeholder={`${t.result} *`}
                        value={entry.result}
                        onChange={(e) =>
                          setEducation((prev) =>
                            prev.map((it) =>
                              it.id === entry.id ? { ...it, result: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                      />
                    </div>
                  </div>
                  </motion.div>
                ))}
              </AnimatePresence>

              {education.length < 20 && (
                <button
                  type="button"
                  onClick={() =>
                    setEducation((prev) => [
                      ...prev,
                      {
                        id: `edu-${Date.now()}-${prev.length}`,
                        degree: '',
                        institution: '',
                        subject: '',
                        passingYear: '',
                        result: '',
                      },
                    ])
                  }
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--brand-primary)]/60 bg-[var(--surface-subtle)] text-xs font-bold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/5"
                >
                  <Plus className="h-4 w-4" />
                  <span>
                    {lang === 'bn'
                      ? 'আরও একটি শিক্ষাগত যোগ্যতা যোগ করুন (SSC / HSC / Honours / Masters)'
                      : 'Add Another Qualification (SSC / HSC / Honours / Master’s)'}
                  </span>
                </button>
              )}
            </div>

            {/* Experience Repeatable List */}
            <div className="space-y-3 border-t border-[var(--border-hairline)] pt-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {t.experienceSection}
                  {customFields.requireExperience ? ' *' : ''}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setExperience((prev) => [
                      ...prev,
                      {
                        id: `exp-${Date.now()}`,
                        organization: '',
                        designation: '',
                        startDate: '',
                        endDate: 'Present',
                        responsibilities: '',
                      },
                    ])
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--surface-subtle)]"
                >
                  <Plus className="h-4 w-4" />
                  <span>{t.addExperience}</span>
                </button>
              </div>

              {experience.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border-hairline)] p-4 text-xs text-[var(--text-muted)]">
                  {lang === 'bn'
                    ? 'কোনো কর্মঅভিজ্ঞতা যোগ করা হয়নি। অভিজ্ঞতা থাকলে "+ অভিজ্ঞতা যোগ করুন" বাটনে ক্লিক করুন।'
                    : 'No work experience added yet. Click "Add Experience" if applicable.'}
                </p>
              ) : (
                <AnimatePresence initial={false}>
                  {experience.map((exp, idx) => (
                    <motion.div
                      key={exp.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-3 rounded-xl border border-[var(--border-hairline)] p-4"
                    >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-muted)]">
                        #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExperience((prev) => prev.filter((item) => item.id !== exp.id))
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[var(--status-danger)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{t.remove}</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        placeholder={`${t.organization} *`}
                        value={exp.organization}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((it) =>
                              it.id === exp.id ? { ...it, organization: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                      />
                      <input
                        type="text"
                        required
                        placeholder={`${t.designation} *`}
                        value={exp.designation}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((it) =>
                              it.id === exp.id ? { ...it, designation: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm"
                      />
                      <input
                        type="text"
                        required
                        placeholder={`${t.startDate} (YYYY-MM)`}
                        value={exp.startDate}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((it) =>
                              it.id === exp.id ? { ...it, startDate: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm font-mono-tabular"
                      />
                      <input
                        type="text"
                        placeholder={`${t.endDate} (YYYY-MM / Present)`}
                        value={exp.endDate}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((it) =>
                              it.id === exp.id ? { ...it, endDate: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm font-mono-tabular"
                      />
                      <input
                        type="text"
                        placeholder={t.responsibilities}
                        value={exp.responsibilities}
                        onChange={(e) =>
                          setExperience((prev) =>
                            prev.map((it) =>
                              it.id === exp.id ? { ...it, responsibilities: e.target.value } : it
                            )
                          )
                        }
                        className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-3 text-sm sm:col-span-2"
                      />
                    </div>
                  </motion.div>
                  ))}
                </AnimatePresence>
              )}
            </div>

            <div className="hidden items-center justify-between pt-2 sm:flex">
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm font-medium"
              >
                {t.back}
              </button>
              <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2 px-6 text-sm">
                <span>{saving ? t.saving : t.saveNext}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {/* STEP 4: Document Upload (AES-256 Encrypted, Multi-Certificates, Reference Letter, Skills & Skill Certificates) */}
        {step === 4 && (() => {
          const academicCertDocs = Object.values(docs).filter((d) =>
            isAcademicCertificateDocType(d.docType)
          );
          const referenceLetterDocs = Object.values(docs).filter((d) =>
            isReferenceLetterDocType(d.docType)
          );
          const skillCertDocs = Object.values(docs).filter((d) =>
            isSkillCertificateDocType(d.docType)
          );

          const quickSkillSuggestions = [
            'MS Excel & Office',
            'Financial Analysis',
            'Customer Service',
            'Core Banking',
            'Tally & Accounting',
            'Data Analysis & MIS',
            'Communication',
          ];

          const renderUploadedThumb = (docItem: DocumentMeta, titleLabel: string) => {
            const previewUri = docPreviews[docItem.docType];
            const isImg = Boolean(
              previewUri &&
                (docItem.mimeType?.startsWith('image/') || previewUri.startsWith('data:image/'))
            );
            const isPdf = Boolean(
              previewUri &&
                (docItem.mimeType === 'application/pdf' ||
                  previewUri.startsWith('data:application/pdf'))
            );
            const isBusy = uploadingType === docItem.docType;

            return (
              <motion.div
                key={docItem.docType}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/45 p-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--brand-primary)]">{titleLabel}</p>
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {docItem.fileName}
                      </p>
                      <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                        {Math.max(1, Math.round(docItem.fileSize / 1024))} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteDoc(docItem.docType)}
                      aria-label={`${t.remove} ${docItem.fileName}`}
                      className="inline-flex min-h-[32px] min-w-[32px] shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-white text-[var(--status-danger)] hover:bg-[var(--status-danger)]/5 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {isImg && previewUri && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewDocModal({
                          label: titleLabel,
                          mimeType: docItem.mimeType,
                          dataUri: previewUri,
                          fileName: docItem.fileName,
                        })
                      }
                      className="group relative mt-2.5 block w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-white text-left"
                    >
                      <img
                        src={previewUri}
                        alt={docItem.fileName}
                        className="h-24 w-full object-contain p-1"
                      />
                      <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        <ZoomIn className="h-3 w-3" />
                        <span>{lang === 'bn' ? 'দেখুন' : 'Preview'}</span>
                      </span>
                    </button>
                  )}

                  {isPdf && previewUri && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewDocModal({
                          label: titleLabel,
                          mimeType: 'application/pdf',
                          dataUri: previewUri,
                          fileName: docItem.fileName,
                        })
                      }
                      className="mt-2.5 inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-white px-2.5 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--surface-subtle)]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{lang === 'bn' ? 'PDF প্রিভিউ' : 'Preview PDF'}</span>
                    </button>
                  )}
                </div>

                <label className="mt-2.5 flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-white px-3 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{isBusy ? (lang === 'bn' ? 'আপলোড হচ্ছে...' : 'Uploading...') : lang === 'bn' ? 'পরিবর্তন করুন' : 'Replace'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handleUploadDoc(docItem.docType, f);
                    }}
                    className="sr-only"
                  />
                </label>
              </motion.div>
            );
          };

          return (
            <div className="space-y-6">
              <div>
                <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.step4}</h2>
                <div className="mt-2 flex items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
                  <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
                  <p>{t.encryptionNotice}</p>
                </div>
                {docs.nid && (!docs.nid_front || !docs.nid_back) && (
                  <div className="mt-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                    {lang === 'bn'
                      ? 'আপনার পূর্ববর্তী ড্রাফটে একক NID ফাইল সংরক্ষিত আছে। চাইলে এখনই সামনের ও পেছনের অংশ আলাদাভাবে আপলোড করতে পারবেন।'
                      : 'A legacy single NID file is present in your draft; you can upload Front and Back sides separately below.'}
                  </div>
                )}
              </div>

              {/* 1. Core Required Identity & CV Grid */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {(
                  [
                    { type: 'photo', label: t.docPhoto, accept: 'image/jpeg,image/png,image/webp' },
                    { type: 'signature', label: t.docSignature, accept: 'image/jpeg,image/png,image/webp' },
                    { type: 'nid_front', label: t.docNidFront, accept: 'image/jpeg,image/png,image/webp,application/pdf' },
                    { type: 'nid_back', label: t.docNidBack, accept: 'image/jpeg,image/png,image/webp,application/pdf' },
                    { type: 'cv', label: t.docCv, accept: 'image/jpeg,image/png,image/webp,application/pdf' },
                  ] as const
                ).map((item) => {
                  const uploaded = docs[item.type];
                  const previewUri = docPreviews[item.type];
                  const isImagePreview = Boolean(
                    previewUri &&
                      (uploaded?.mimeType?.startsWith('image/') ||
                        previewUri.startsWith('data:image/'))
                  );
                  const isPdfPreview = Boolean(
                    previewUri &&
                      (uploaded?.mimeType === 'application/pdf' ||
                        previewUri.startsWith('data:application/pdf'))
                  );
                  const isBusy = uploadingType === item.type;
                  return (
                    <div
                      key={item.type}
                      className={`flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] p-4 ${
                        item.type === 'cv' ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <div>
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          {item.label} *
                        </p>

                        {isImagePreview && previewUri && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDocModal({
                                label: item.label,
                                mimeType: uploaded?.mimeType || 'image/jpeg',
                                dataUri: previewUri,
                                fileName: uploaded?.fileName || `${item.type}.jpg`,
                              })
                            }
                            className="group relative mt-3 block w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-white text-left"
                          >
                            <img
                              src={previewUri}
                              alt={item.label}
                              className={`w-full ${
                                item.type === 'photo'
                                  ? 'mx-auto h-32 w-28 object-cover'
                                  : item.type === 'signature'
                                  ? 'h-16 object-contain p-1.5'
                                  : 'h-32 object-contain p-1.5'
                              }`}
                            />
                            <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">
                              <ZoomIn className="h-3 w-3" />
                              <span>{lang === 'bn' ? 'বড় করে দেখুন' : 'Preview'}</span>
                            </span>
                          </button>
                        )}

                        {isPdfPreview && previewUri && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewDocModal({
                                label: item.label,
                                mimeType: 'application/pdf',
                                dataUri: previewUri,
                                fileName: uploaded?.fileName || `${item.type}.pdf`,
                              })
                            }
                            className="mt-3 inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--border-hairline)]"
                          >
                            <FileText className="h-4 w-4" />
                            <span>{lang === 'bn' ? 'PDF প্রিভিউ দেখুন' : 'Preview PDF Document'}</span>
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}

                        {uploaded && (
                          <motion.div
                            key={uploaded.fileName}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                            className="mt-3 flex items-center gap-2 text-xs font-medium text-[var(--status-success)]"
                          >
                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--status-success)]/15 text-[var(--status-success)]">
                              <motion.svg
                                viewBox="0 0 16 16"
                                fill="none"
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              >
                                <motion.path
                                  d="M3.5 8.5L6.5 11.5L12.5 4.5"
                                  stroke="currentColor"
                                  strokeWidth="2.2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  initial={{ pathLength: 0 }}
                                  animate={{ pathLength: 1 }}
                                  transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
                                />
                              </motion.svg>
                            </span>
                            <span className="truncate">{uploaded.fileName}</span>
                            <span className="font-mono-tabular text-[var(--text-muted)]">
                              ({Math.round(uploaded.fileSize / 1024)} KB)
                            </span>
                          </motion.div>
                        )}
                      </div>

                      <label className="mt-4 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-[var(--brand-primary)] bg-[var(--brand-primary)]/5 px-4 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/10">
                        <Upload className="h-4 w-4" />
                        <span>
                          {isBusy
                            ? lang === 'bn'
                              ? 'আপলোড হচ্ছে...'
                              : 'Uploading...'
                            : uploaded
                            ? lang === 'bn'
                              ? 'পরিবর্তন করুন'
                              : 'Replace File'
                            : t.uploadFile}
                        </span>
                        <input
                          type="file"
                          accept={item.accept}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) handleUploadDoc(item.type, f);
                          }}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  );
                })}
              </div>

              {/* 2. Educational Certificates — Multiple Upload Section */}
              <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[var(--text-primary)]">
                      {t.docCert} *
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {lang === 'bn'
                        ? 'শুধু সর্বশেষ সনদ নয় — এসএসসি, এইচএসসি, অনার্স/স্নাতক ও মাস্টার্স সহ সবগুলো শিক্ষাগত সনদপত্র একের পর এক যুক্ত করুন (কমপক্ষে ১টি আবশ্যক)।'
                        : 'Upload all of your academic certificates one by one (SSC, HSC, Bachelor, Master’s). At least 1 academic certificate is required.'}
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[var(--brand-primary)]">
                    {academicCertDocs.length} {lang === 'bn' ? 'টি আপলোড হয়েছে' : 'uploaded'}
                  </span>
                </div>

                {academicCertDocs.length > 0 && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <AnimatePresence initial={false}>
                      {academicCertDocs.map((docItem, idx) =>
                        renderUploadedThumb(
                          docItem,
                          lang === 'bn'
                            ? `শিক্ষাগত সনদ #${idx + 1}`
                            : `Academic Certificate #${idx + 1}`
                        )
                      )}
                    </AnimatePresence>
                  </div>
                )}

                <label className="flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-[var(--brand-primary)] bg-[var(--brand-primary)]/5 px-4 text-xs font-bold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/10">
                  <Plus className="h-4 w-4" />
                  <span>
                    {uploadingType?.startsWith('certificate')
                      ? lang === 'bn'
                        ? 'সনদ আপলোড হচ্ছে...'
                        : 'Uploading...'
                      : academicCertDocs.length === 0
                      ? lang === 'bn'
                        ? 'প্রথম শিক্ষাগত সনদপত্র আপলোড করুন'
                        : 'Upload Academic Certificate'
                      : t.docAddCert}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => {
                      const files = e.target.files;
                      void handleUploadMultiFiles('certificate', files);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>

              {/* 3. Dedicated Reference Letter Section (Required) */}
              <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[var(--text-primary)]">
                      {t.docRefLetter} *
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {lang === 'bn'
                        ? 'পূর্ববর্তী কর্মস্থল, শিক্ষক বা পরিচিত সুপারিশকারীর কাছ থেকে প্রাপ্ত রেফারেন্স লেটার এখানে আপলোড করুন (সর্বনিম্ন ১টি রেফারেন্স লেটার আপলোড করা আবশ্যক)।'
                        : 'Upload a Reference Letter from your previous employer, supervisor, or academic referee (At least 1 Reference Letter is required).'}
                    </p>
                  </div>
                  <span
                    className={`font-mono-tabular text-xs font-semibold ${
                      referenceLetterDocs.length > 0
                        ? 'text-[var(--brand-primary)]'
                        : 'text-[var(--status-warning)]'
                    }`}
                  >
                    {referenceLetterDocs.length} {lang === 'bn' ? 'টি আপলোড হয়েছে' : 'uploaded'}
                  </span>
                </div>

                {referenceLetterDocs.length > 0 && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <AnimatePresence initial={false}>
                      {referenceLetterDocs.map((docItem, idx) =>
                        renderUploadedThumb(
                          docItem,
                          referenceLetterDocs.length > 1
                            ? lang === 'bn'
                              ? `রেফারেন্স লেটার #${idx + 1}`
                              : `Reference Letter #${idx + 1}`
                            : lang === 'bn'
                            ? 'রেফারেন্স লেটার'
                            : 'Reference Letter'
                        )
                      )}
                    </AnimatePresence>
                  </div>
                )}

                <label className="flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-[var(--brand-primary)] bg-[var(--brand-primary)]/5 px-4 text-xs font-bold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/10">
                  <Upload className="h-4 w-4" />
                  <span>
                    {uploadingType?.startsWith('reference_letter')
                      ? lang === 'bn'
                        ? 'রেফারেন্স লেটার আপলোড হচ্ছে...'
                        : 'Uploading Reference Letter...'
                      : referenceLetterDocs.length > 0
                      ? lang === 'bn'
                        ? 'আরও রেফারেন্স লেটার যোগ করুন'
                        : 'Add Another Reference Letter'
                      : t.docAddRefLetter}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => {
                      const files = e.target.files;
                      void handleUploadMultiFiles('reference_letter', files);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>

              {/* 4. Skills & Skill Certificates Section */}
              <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      {t.skillsSectionTitle}
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {lang === 'bn'
                        ? 'আপনি কোন কোন স্কিলে দক্ষ তা লিখুন এবং সেই সাথে আপনার অর্জিত স্কিল সার্টিফিকেটসমূহ (যদি থাকে) আপলোড করুন।'
                        : 'List your key technical, banking, or professional skills and upload any supporting Skill Certificates.'}
                    </p>
                  </div>
                  {savingSkills && (
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">
                      {t.saving}
                    </span>
                  )}
                </div>

                {/* Skills Input & Quick Suggestions */}
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                    {t.skillsInputLabel}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={skillInput}
                      maxLength={80}
                      onChange={(e) => setSkillInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddSkill(skillInput);
                        }
                      }}
                      placeholder={
                        lang === 'bn'
                          ? 'স্কিলের নাম লিখে যোগ করুন (যেমন: MS Excel, Core Banking)...'
                          : 'Type a skill (e.g., MS Excel, Credit Analysis) and press Enter...'
                      }
                      className="min-h-[42px] flex-1 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-card)] px-3 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddSkill(skillInput)}
                      disabled={!skillInput.trim() || skills.length >= 30}
                      className="btn-navy inline-flex min-h-[42px] items-center gap-1.5 px-4 text-xs disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t.addSkillBtn}</span>
                    </button>
                  </div>

                  {/* Quick Suggestions */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">
                      {lang === 'bn' ? 'জনপ্রিয় স্কিল:' : 'Suggested:'}
                    </span>
                    {quickSkillSuggestions.map((item) => {
                      const alreadyAdded = skills.some(
                        (s) => s.toLowerCase() === item.toLowerCase()
                      );
                      return (
                        <button
                          key={item}
                          type="button"
                          disabled={alreadyAdded || skills.length >= 30}
                          onClick={() => handleAddSkill(item)}
                          className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)] disabled:opacity-45"
                        >
                          {alreadyAdded ? `✓ ${item}` : `+ ${item}`}
                        </button>
                      );
                    })}
                  </div>

                  {/* Added Skills List */}
                  {skills.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {skills.map((skill) => (
                        <span
                          key={skill}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--brand-primary)]/35 bg-[var(--brand-primary)]/8 px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)]"
                        >
                          <span>{skill}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSkill(skill)}
                            aria-label={`${t.remove} ${skill}`}
                            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--status-danger)]/10 hover:text-[var(--status-danger)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Skill Certificates Multi-Upload */}
                <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[var(--text-primary)]">
                      {t.docSkillCert}
                    </p>
                    <span className="font-mono-tabular text-xs font-semibold text-[var(--text-muted)]">
                      {skillCertDocs.length} {lang === 'bn' ? 'টি আপলোড হয়েছে' : 'uploaded'}
                    </span>
                  </div>

                  {skillCertDocs.length > 0 && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <AnimatePresence initial={false}>
                        {skillCertDocs.map((docItem, idx) =>
                          renderUploadedThumb(
                            docItem,
                            lang === 'bn'
                              ? `স্কিল সার্টিফিকেট #${idx + 1}`
                              : `Skill Certificate #${idx + 1}`
                          )
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-[var(--brand-primary)]/70 bg-[var(--surface-subtle)] px-4 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary)]/5">
                    <Plus className="h-4 w-4" />
                    <span>
                      {uploadingType?.startsWith('skill_certificate')
                        ? lang === 'bn'
                          ? 'স্কিল সার্টিফিকেট আপলোড হচ্ছে...'
                          : 'Uploading Skill Certificate...'
                        : t.docAddSkillCert}
                    </span>
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => {
                        const files = e.target.files;
                        void handleUploadMultiFiles('skill_certificate', files);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              <div className="hidden items-center justify-between pt-2 sm:flex">
                <button
                  type="button"
                  onClick={() => goToStep(3)}
                  className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm font-medium"
                >
                  {t.back}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveStep4}
                  className="btn-primary inline-flex items-center gap-2 px-6 text-sm"
                >
                  <span>{saving ? t.saving : t.saveNext}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })()}

        {/* STEP 5: Payment Gate */}
        {step === 5 && (
          <form id="step5-form" onSubmit={handleVerifyPayment} className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.paymentTitle}</h2>
              <div className="mt-2 flex items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
                <p>{t.paymentLockInfo}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--brand-navy)] p-5 text-white">
              <div>
                <p className="text-xs opacity-75">{t.fee}</p>
                <p className="font-mono-tabular text-2xl font-bold">৳{tenant.feeAmount} BDT</p>
              </div>
              <div className="text-right text-xs opacity-85">
                <p>{lang === 'bn' ? tenant.nameBn : tenant.nameEn}</p>
                <p className="font-mono-tabular">{selectedJob?.code}</p>
              </div>
            </div>

            {/* Dynamic Gateway Channel Tabs */}
            <div>
              <p className="mb-2 text-sm font-semibold text-[var(--text-primary)]">
                {t.paymentMethod}
              </p>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {paymentChannels.map((ch) => {
                  const isSelected = effectivePaymentMethod === ch.method;
                  return (
                    <motion.button
                      key={ch.id || ch.method}
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setPaymentMethod(ch.method)}
                      className={`relative flex min-h-[46px] items-center justify-center gap-2 overflow-hidden rounded-[10px] border px-3 text-sm font-semibold transition-colors duration-150 ${
                        isSelected
                          ? 'border-transparent text-white'
                          : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="wizard-gateway-active-bg"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          style={{ backgroundColor: ch.badgeColor || 'var(--brand-primary)' }}
                          className="absolute inset-0 rounded-[10px]"
                          aria-hidden="true"
                        />
                      )}
                      {ch.badgeColor && !isSelected && (
                        <span
                          className="relative z-10 h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: ch.badgeColor }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{ch.method}</span>
                    </motion.button>
                  );
                })}
              </div>
            </div>

            {activeChannel && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {activeChannel.method} — {activeChannel.accountType}
                  </span>
                  <span className="font-mono-tabular text-base font-bold text-[var(--brand-primary)]">
                    {activeChannel.accountNumber}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  {lang === 'bn' ? activeChannel.instructionsBn : activeChannel.instructionsEn}
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="floating-field">
                <input
                  id="senderNumber"
                  type="text"
                  required
                  placeholder=" "
                  value={senderNumber}
                  onChange={(e) => setSenderNumber(e.target.value)}
                  className="floating-input font-mono-tabular"
                />
                <label htmlFor="senderNumber" className="floating-label">
                  {t.senderNumber} *
                </label>
              </div>

              <div className="floating-field">
                <input
                  id="trxId"
                  type="text"
                  required
                  placeholder=" "
                  value={trxId}
                  onChange={(e) => setTrxId(e.target.value)}
                  className="floating-input font-mono-tabular uppercase"
                />
                <label htmlFor="trxId" className="floating-label">
                  {t.trxId} *
                </label>
              </div>
            </div>

            <div className="hidden items-center justify-between pt-2 sm:flex">
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm font-medium"
              >
                {t.back}
              </button>
              <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2 px-6 text-sm">
                <CreditCard className="h-4 w-4" />
                <span>{saving ? t.saving : t.verifyPaymentBtn}</span>
              </button>
            </div>
          </form>
        )}

        {/* STEP 6: Review & Final Submit */}
        {step === 6 && (
          <form id="step6-form" onSubmit={handleFinalSubmit} className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">{t.reviewTitle}</h2>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)]">
              <div className="p-4">
                <p className="text-xs font-semibold text-[var(--brand-primary)]">{t.step1}</p>
                <p className="mt-1 font-bold text-[var(--text-primary)]">
                  {selectedJob ? (lang === 'bn' ? selectedJob.titleBn : selectedJob.titleEn) : ''}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 p-4 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-xs text-[var(--text-muted)]">{t.fullName}</span>
                  <p className="font-semibold text-[var(--text-primary)]">{fullName}</p>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)]">NID</span>
                  <p className="font-mono-tabular font-semibold text-[var(--text-primary)]">{nid}</p>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)]">{t.mobile}</span>
                  <p className="font-mono-tabular font-semibold text-[var(--text-primary)]">{mobile}</p>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)]">{t.email}</span>
                  <p className="font-semibold text-[var(--text-primary)]">{email}</p>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)]">{t.district}</span>
                  <p className="font-semibold text-[var(--text-primary)]">{district}</p>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)]">{t.step4}</span>
                  <p className="font-semibold text-[var(--status-success)]">
                    {Object.keys(docs).length} {t.uploaded}
                  </p>
                </div>
              </div>

              {Object.keys(docs).length > 0 && (
                <div className="p-4">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--brand-primary)]">
                      {t.step4} ({Object.keys(docs).length})
                    </p>
                    <button
                      type="button"
                      onClick={() => goToStep(4)}
                      className="text-xs font-semibold text-[var(--brand-primary)] hover:underline"
                    >
                      {lang === 'bn'
                        ? 'ডকুমেন্ট / রেফারেন্স লেটার সম্পাদনা করুন'
                        : 'Edit Documents / Reference Letter'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5">
                    {Object.values(docs).map((docMeta) => {
                      const pUri = docPreviews[docMeta.docType];
                      const fixedLabelMap: Record<string, string> = {
                        photo: t.docPhoto,
                        signature: t.docSignature,
                        nid: t.docNid,
                        nid_front: t.docNidFront,
                        nid_back: t.docNidBack,
                        cv: t.docCv,
                        reference_letter: lang === 'bn' ? 'রেফারেন্স লেটার' : 'Reference Letter',
                      };
                      const label =
                        fixedLabelMap[docMeta.docType] ||
                        (isAcademicCertificateDocType(docMeta.docType)
                          ? lang === 'bn'
                            ? `শিক্ষাগত সনদ (${docMeta.fileName})`
                            : `Certificate (${docMeta.fileName})`
                          : isSkillCertificateDocType(docMeta.docType)
                          ? lang === 'bn'
                            ? `স্কিল সনদ (${docMeta.fileName})`
                            : `Skill Cert (${docMeta.fileName})`
                          : isReferenceLetterDocType(docMeta.docType)
                          ? lang === 'bn'
                            ? `রেফারেন্স লেটার (${docMeta.fileName})`
                            : `Reference (${docMeta.fileName})`
                          : docMeta.docType);
                      const isImg =
                        docMeta.mimeType?.startsWith('image/') ||
                        pUri?.startsWith('data:image/');
                      return (
                        <button
                          key={docMeta.docType}
                          type="button"
                          onClick={() =>
                            pUri &&
                            setPreviewDocModal({
                              label,
                              mimeType: docMeta.mimeType,
                              dataUri: pUri,
                              fileName: docMeta.fileName,
                            })
                          }
                          className="rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/50 p-2 text-left hover:border-[var(--brand-primary)]"
                        >
                          <p className="truncate text-[10px] font-bold text-[var(--text-primary)]">
                            {label}
                          </p>
                          {isImg && pUri ? (
                            <img
                              src={pUri}
                              alt={label}
                              className="mt-1.5 h-16 w-full rounded bg-white object-contain p-0.5"
                            />
                          ) : (
                            <div className="mt-1.5 flex h-16 items-center justify-center rounded bg-white text-[11px] font-semibold text-[var(--brand-primary)]">
                              <FileText className="mr-1 h-3.5 w-3.5" />
                              PDF
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="p-4 text-sm">
                <p className="text-xs font-semibold text-[var(--brand-primary)]">{t.step3}</p>
                <ul className="mt-2 space-y-1">
                  {education.map((e) => (
                    <li key={e.id} className="text-xs text-[var(--text-secondary)]">
                      {e.degree} ({e.subject}) — {e.institution} ({e.passingYear}) · {e.result}
                    </li>
                  ))}
                </ul>
                {skills.length > 0 && (
                  <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
                    <p className="text-xs font-semibold text-[var(--brand-primary)]">
                      {lang === 'bn' ? 'দক্ষতাসমূহ (Skills)' : 'Skills'}
                    </p>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {skills.join(' · ')}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                <div>
                  <p className="text-xs text-[var(--text-muted)]">{t.paymentTitle}</p>
                  <p className="font-mono-tabular font-bold text-[var(--text-primary)]">
                    {effectivePaymentMethod} · TrxID: {trxId}
                  </p>
                </div>
                <span className="text-xs font-semibold text-[var(--status-success)]">
                  {paymentStatus === 'approved' ? t.statusVerified : t.statusPaymentVerifying}
                </span>
              </div>
            </div>

            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-subtle)] p-4 text-sm">
              <input
                type="checkbox"
                checked={declarationAccepted}
                onChange={(e) => setDeclarationAccepted(e.target.checked)}
                className="mt-1 h-4 w-4 accent-[var(--brand-primary)]"
              />
              <span className="leading-relaxed text-[var(--text-primary)]">{t.declarationText}</span>
            </label>

            <div className="hidden items-center justify-between pt-2 sm:flex">
              <button
                type="button"
                onClick={() => goToStep(5)}
                className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-sm font-medium"
              >
                {t.back}
              </button>
              <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2 px-6 text-sm">
                <CheckCircle2 className="h-4 w-4" />
                <span>{saving ? t.saving : t.submitApplication}</span>
              </button>
            </div>
          </form>
        )}
            </motion.div>
          </AnimatePresence>
      </div>

      {/* Compact Sticky Mobile CTA Bar (<= 68px height, compliant with 15% mobile sticky cap) */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--surface-card)]/95 px-4 py-2.5 backdrop-blur-xs sm:hidden">
        <div className="flex items-center justify-between gap-3">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => goToStep(step - 1)}
              className="min-h-[44px] rounded-[10px] border border-[var(--border-hairline)] px-4 text-xs font-semibold"
            >
              {t.back}
            </button>
          ) : (
            <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
              {t.stepLabel} {step}/6
            </span>
          )}

          {step === 1 && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveStep1}
              className="btn-primary flex-1 px-4 text-xs"
            >
              {saving ? t.saving : t.saveNext}
            </button>
          )}
          {step === 2 && (
            <button
              type="submit"
              form="step2-form"
              disabled={saving}
              className="btn-primary flex-1 px-4 text-xs"
            >
              {saving ? t.saving : t.saveNext}
            </button>
          )}
          {step === 3 && (
            <button
              type="submit"
              form="step3-form"
              disabled={saving}
              className="btn-primary flex-1 px-4 text-xs"
            >
              {saving ? t.saving : t.saveNext}
            </button>
          )}
          {step === 4 && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveStep4}
              className="btn-primary flex-1 px-4 text-xs"
            >
              {saving ? t.saving : t.saveNext}
            </button>
          )}
          {step === 5 && (
            <button
              type="submit"
              form="step5-form"
              disabled={saving}
              className="btn-primary flex-1 px-4 text-xs"
            >
              {saving ? t.saving : t.verifyPaymentBtn}
            </button>
          )}
          {step === 6 && (
            <button
              type="submit"
              form="step6-form"
              disabled={saving}
              className="btn-primary flex-1 px-4 text-xs"
            >
              {saving ? t.saving : t.submitApplication}
            </button>
          )}
        </div>
      </div>
      {/* Document Preview Lightbox Modal */}
      {previewDocModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="card-surface flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden p-4">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div>
                <p className="text-sm font-bold text-[var(--text-primary)]">
                  {previewDocModal.label}
                </p>
                <p className="text-xs text-[var(--text-muted)]">{previewDocModal.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDocModal(null)}
                className="min-h-[38px] min-w-[38px] rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 flex-1 overflow-auto rounded-lg bg-[var(--surface-subtle)] p-2">
              {previewDocModal.mimeType.startsWith('image/') ||
              previewDocModal.dataUri.startsWith('data:image/') ? (
                <img
                  src={previewDocModal.dataUri}
                  alt={previewDocModal.fileName}
                  className="mx-auto max-h-[70vh] w-auto rounded object-contain"
                />
              ) : (
                <iframe
                  src={previewDocModal.dataUri}
                  title={previewDocModal.fileName}
                  className="h-[70vh] w-full rounded bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </MotionConfig>
  );
};
