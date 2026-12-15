'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Vapi from '@vapi-ai/web';
import { v4 as uuidv4 } from 'uuid';
import VoiceOrb from './VoiceOrb';
import SafetyModal from './SafetyModal';
import PricingScreen from './PricingScreen';

type CallState = 'idle' | 'connecting' | 'active' | 'ai-speaking' | 'user-speaking' | 'ended';

interface TranscriptEntry {
    role: 'user' | 'assistant';
    text: string;
    timestamp: Date;
}

const PHASE_LABELS = [
    'Getting Started',
    'Mapping Tolerations',
    'Finding the Pattern',
    'Your Strengths',
    'Origin Story',
    'Coding the Pattern',
    'Your Invisible Rule',
    'Observation Period',
    '30-Day Strategy',
];

export default function VoiceInterface() {
    const [callState, setCallState] = useState<CallState>('idle');
    const [hasStarted, setHasStarted] = useState(false);
    const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
    const [currentPhaseIndex, setCurrentPhaseIndex] = useState(0);
    const [volumeLevel, setVolumeLevel] = useState(0);
    const [showPricing, setShowPricing] = useState(false);
    const [selectedTier, setSelectedTier] = useState<1 | 2 | null>(null);
    const [showSafety, setShowSafety] = useState(false);
    const [playingTestimonial, setPlayingTestimonial] = useState<number | null>(null);
    const [isMuted, setIsMuted] = useState(false);
    const [sessionId] = useState(() => uuidv4());
    const [callDuration, setCallDuration] = useState(0);
    const [showTranscript, setShowTranscript] = useState(false);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [connectionTimedOut, setConnectionTimedOut] = useState(false);
    const [isProcessingReport, setIsProcessingReport] = useState(false);

    const [emailCaptured, setEmailCaptured] = useState(false);
    const [capturedFirstName, setCapturedFirstName] = useState('');
    const [capturedEmail, setCapturedEmail] = useState('');
    const [showEarlyCapture, setShowEarlyCapture] = useState(false);
    const [earlyName, setEarlyName] = useState('');
    const [earlyEmail, setEarlyEmail] = useState('');
    const [earlyError, setEarlyError] = useState('');
    const [earlySubmitting, setEarlySubmitting] = useState(false);

    const [freeToken, setFreeToken] = useState('');
    const [freeTokenValid, setFreeTokenValid] = useState(false);

    const vapiRef = useRef<InstanceType<typeof Vapi> | null>(null);
    const transcriptRef = useRef<HTMLDivElement>(null);
    const durationRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const callStartTimeRef = useRef<number | null>(null);
    const connectionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hasSubmittedRef = useRef(false);
    const emailCapturedRef = useRef(false);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const ce = localStorage.getItem('captured_email');
        const cf = localStorage.getItem('captured_firstName');
        if (ce) setEarlyEmail(ce);
        if (cf) setEarlyName(cf);

        const urlToken = new URLSearchParams(window.location.search).get('token') || '';
        if (!urlToken) return;
        setFreeToken(urlToken);
        fetch('/api/validate-free-token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: urlToken }),
        })
            .then(r => r.json())
            .then(d => setFreeTokenValid(!!d?.valid))
            .catch(() => setFreeTokenValid(false));
    }, []);

    useEffect(() => {
        if (transcriptRef.current) {
            transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
        }
    }, [transcript]);

    useEffect(() => {
        if (callState === 'active' || callState === 'ai-speaking' || callState === 'user-speaking') {
            if (!callStartTimeRef.current) callStartTimeRef.current = Date.now();
            durationRef.current = setInterval(() => {
                setCallDuration(Math.floor((Date.now() - (callStartTimeRef.current || Date.now())) / 1000));
            }, 1000);
        } else {
            if (durationRef.current) clearInterval(durationRef.current);
        }
        return () => {
            if (durationRef.current) clearInterval(durationRef.current);
        };
    }, [callState]);

    const formatDuration = (seconds: number) => {
        const m = Math.floor(seconds / 60).toString().padStart(2, '0');
        const s = (seconds % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
    };

    const detectPhase = useCallback((text: string) => {
        const lower = text.toLowerCase();
        if (lower.includes('tolerating') || lower.includes('toleration') || lower.includes('putting up with')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 1));
        } else if (lower.includes('repeating') || lower.includes('pattern across') || lower.includes('theme')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 2));
        } else if (lower.includes('survived') || lower.includes('overcome') || lower.includes('what you had to become')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 3));
        } else if (lower.includes('first house') || lower.includes('growing up') || lower.includes('childhood') || lower.includes('emotional climate')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 4));
        } else if (lower.includes('survival signal') || lower.includes('five elements') || lower.includes('threat theme')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 5));
        } else if (lower.includes('invisible rule') || lower.includes('when i detect') || lower.includes('how much does this land')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 6));
        } else if (lower.includes('observation') || lower.includes('7 to 10 days') || lower.includes('notice the pattern')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 7));
        } else if (lower.includes('counter-strategy') || lower.includes('30-day') || lower.includes('micro-action')) {
            setCurrentPhaseIndex(prev => Math.max(prev, 8));
        }
    }, []);

    const checkForCapturePrompt = useCallback((text: string) => {
        if (emailCapturedRef.current) return;
        const lower = text.toLowerCase();
        const promptPatterns = [
            /\bname\b.{0,40}\bemail\b/i,
            /\bemail\b.{0,40}\bname\b/i,
            /where (?:should|would) (?:i|we) (?:reach|contact)/i,
            /before we wrap up/i,
            /on the screen/i,
            /a box (?:will|is)/i,
            /a (?:form|screen) (?:will|is)/i,
            /fill (?:out|in) (?:a|the|your)/i,
            /enter your/i,
        ];
        if (promptPatterns.some(p => p.test(lower))) {
            setShowEarlyCapture(prevShow => {
                if (prevShow) return prevShow;
                setTimeout(() => setShowEarlyCapture(true), 1500);
                return prevShow;
            });
        }
    }, []);

    const checkDistress = useCallback((text: string) => {
        const distressPatterns = [
            /\b(8|9|10)\s*(?:out of|\/)\s*10/i,
            /i(?:'m| am) (overwhelmed|in crisis|not okay|falling apart|can't breathe)/i,
            /can(?:'t| not) (?:breathe|stop crying|do this)/i,
        ];
        if (distressPatterns.some(p => p.test(text))) {
            setShowSafety(true);
        }
    }, []);

    const handleLeadSubmit = useCallback(async (firstName: string, email: string, tierOverride?: 1 | 2 | null, coupon?: string) => {
        if (hasSubmittedRef.current) return;
        hasSubmittedRef.current = true;
        setIsProcessingReport(true);

        const tier = tierOverride !== undefined ? tierOverride : selectedTier;
        const reportTier: 1 | 2 = tier === 1 ? 1 : 2;
        const transcriptText = transcript
            .map(t => `${t.role === 'user' ? 'USER' : 'GUIDE'}: ${t.text}`)
            .join('\n\n');

        const leadData = {
            firstName,
            email,
            sessionId,
            sessionTranscript: transcriptText,
            workingHypothesis: '',
            confirmedHypothesis: '',
            detectedArchetype: 'Pending voice analysis',
            tolerations: [],
            patternData: {
                threatThemes: [],
                emotionalSignals: [],
                adaptationMoves: [],
                protectedNeeds: [],
                coreBeliefs: [],
                memoryWeights: [],
            },
            completedAt: new Date().toISOString(),
        };

        try {
            await fetch('/api/submit-lead', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...leadData, tags: ['session-completed'] }),
            });
        } catch (err) { console.warn('submit-lead failed:', err); }

        const sessionStateForReport = {
            phase: 'REPORT' as const,
            phaseProgress: 100,
            overallProgress: 100,
            messages: transcript.map(t => ({
                id: uuidv4(),
                role: t.role,
                content: t.text,
                timestamp: t.timestamp,
            })),
            tolerations: [],
            repeatingThemes: [],
            firstHouseMemories: [],
            patternData: leadData.patternData,
            workingHypothesis: '',
            confirmedHypothesis: '',
            detectedArchetype: null,
            confidenceScore: 0,
            observationLogs: [],
            leadCaptured: true,
            leadData,
            safetyTriggered: false,
            sessionId,
        };

        // Safety net: save the transcript BEFORE generating the report, so a
        // long-transcript timeout in generate-report still leaves the session
        // recoverable via /api/refulfill. Fire-and-forget; its failure never
        // blocks report generation.
        try {
            await fetch('/api/save-session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email,
                    firstName,
                    sessionId,
                    transcript: transcriptText,
                    report: null,
                    sessionState: sessionStateForReport,
                    createdAt: new Date().toISOString(),
                }),
                keepalive: true,
            });
        } catch (err) { console.warn('pre-generation save-session failed:', err); }

        let report: Record<string, string> | null = null;
        try {
            const reportRes = await fetch('/api/generate-report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionState: sessionStateForReport, tier: reportTier }),
            });
            if (!reportRes.ok) throw new Error(`Report generation failed: ${reportRes.status}`);
            const json = await reportRes.json();
            report = json.report ?? null;
        } catch (err) {
            console.error('Report generation error:', err);
        }

        if (typeof window !== 'undefined') {
            localStorage.setItem('bop_report_a', JSON.stringify(report));
            localStorage.setItem('bop_lead_data', JSON.stringify(leadData));
            localStorage.setItem('bop_tier', String(tier));
            try {
                localStorage.setItem('bop_session_state', JSON.stringify(sessionStateForReport));
            } catch (err) { console.warn('Could not persist session state:', err); }
        }

        if (report) {
            try {
                await fetch('/api/save-session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email,
                        firstName,
                        sessionId,
                        transcript: transcriptText,
                        report,
                        sessionState: sessionStateForReport,
                        createdAt: new Date().toISOString(),
                    }),
                });
            } catch (err) { console.warn('save-session failed:', err); }

            if (tier === null) {
                try {
                    fetch('/api/fulfill-deep-dive', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ firstName, email, report, freeToken }),
                        keepalive: true,
                    });
                } catch (err) { console.warn('fulfill-deep-dive trigger failed:', err); }
            } else if (tier === 1) {
                try {
                    const r = await fetch('/api/send-report', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ firstName, email, report, tier, coupon: coupon || null }),
                    });
                    if (!r.ok) {
                        const errText = await r.text();
                        console.error('send-report failed:', r.status, errText);
                        if (typeof window !== 'undefined') {
                            localStorage.setItem('bop_email_error', `Status ${r.status}: ${errText}`);
                        }
                    } else if (typeof window !== 'undefined') {
                        localStorage.setItem('bop_email_sent', 'true');
                    }
                } catch (err) {
                    console.warn('Email send failed:', err);
                    if (typeof window !== 'undefined') {
                        localStorage.setItem('bop_email_error', String(err));
                    }
                }
            }
        }

        if (typeof window !== 'undefined') {
            if (tier === null) {
                const url = freeToken
                    ? `/report?token=${encodeURIComponent(freeToken)}`
                    : '/report';
                window.location.href = url;
            } else if (tier === 1 && coupon) {
                // Coupon applied — skip payment funnel, go straight to processing
                window.location.href = `/processing?tier=1&free=1&coupon=${encodeURIComponent(coupon)}`;
            } else if (tier === 1) {
                // No coupon: go straight to Stripe Checkout for First Light ($7).
                // Never fall through to GHL.
                try {
                    const r = await fetch('/api/create-stripe-checkout', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ firstName, email, tier: 1 }),
                    });
                    const json = await r.json();
                    if (r.ok && json.url) {
                        window.location.href = json.url;
                    } else {
                        console.error('Stripe checkout (tier 1) failed:', json);
                        // Fallback: show First Light page so the user is not stranded.
                        window.location.href = '/processing?tier=1';
                    }
                } catch (err) {
                    console.error('Stripe checkout (tier 1) error:', err);
                    window.location.href = '/processing?tier=1';
                }
            } else {
                // Tier 2 paid: Stripe Checkout (handled elsewhere). Fallback to
                // /processing if anyone reaches this path.
                window.location.href = '/processing?tier=2';
            }
        }
    }, [transcript, sessionId, selectedTier, freeToken, capturedFirstName, capturedEmail]);

    useEffect(() => {
        if (callState !== 'ended') return;
        if (hasSubmittedRef.current) return;
        if (showPricing) return;

        if (!emailCaptured || !capturedEmail || !capturedFirstName) {
            setShowEarlyCapture(true);
            return;
        }

        if (freeTokenValid) {
            handleLeadSubmit(capturedFirstName, capturedEmail);
        } else {
            setShowPricing(true);
        }
    }, [callState, emailCaptured, capturedEmail, capturedFirstName, freeTokenValid, handleLeadSubmit, showPricing]);

    const startCall = useCallback(async () => {
        try {
            await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
            setErrorMessage('Microphone access is needed for the voice session. Please enable your microphone in your browser settings and try again.');
            return;
        }

        if (typeof window !== 'undefined') {
            localStorage.removeItem('bop_report_a');
            localStorage.removeItem('bop_lead_data');
            sessionStorage.removeItem('bop_report_a');
            sessionStorage.removeItem('bop_lead_data');
        }

        hasSubmittedRef.current = false;
        emailCapturedRef.current = false;
        setIsProcessingReport(false);

        setHasStarted(true);
        setErrorMessage(null);
        setConnectionTimedOut(false);
        setCallState('connecting');

        connectionTimeoutRef.current = setTimeout(() => {
            setConnectionTimedOut(true);
            setErrorMessage("We're having trouble connecting. Please make sure your microphone is enabled and try again.");
            setCallState('idle');
            setHasStarted(false);
            if (vapiRef.current) {
                try { vapiRef.current.stop(); } catch { /* ignore */ }
            }
        }, 15000);

        const publicKey = process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY;
        if (!publicKey) {
            if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
            setErrorMessage('VAPI public key not configured. Check your environment variables.');
            setCallState('idle');
            setHasStarted(false);
            return;
        }

        const vapi = new Vapi(publicKey);
        vapiRef.current = vapi;

        vapi.on('call-start', () => {
            if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
            setConnectionTimedOut(false);
            setCallState('active');
            callStartTimeRef.current = Date.now();
        });

        vapi.on('call-end', () => {
            if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
            setTranscript(prev => {
                if (prev.length < 2) {
                    setErrorMessage('The voice session ended unexpectedly. Please check your microphone permissions and try again.');
                    setCallState('idle');
                    setHasStarted(false);
                    return prev;
                }
                setCallState('ended');
                return prev;
            });
        });

        vapi.on('speech-start', () => setCallState('ai-speaking'));
        vapi.on('speech-end', () => { setCallState('active'); setVolumeLevel(0); });
        vapi.on('volume-level', (level: number) => setVolumeLevel(level));

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        vapi.on('message', (message: any) => {
            if (message.type === 'transcript' && message.transcriptType === 'final') {
                const role = message.role as 'user' | 'assistant';
                const text = (message.transcript as string) || '';
                setTranscript(prev => [...prev, { role, text, timestamp: new Date() }]);
                if (role === 'assistant') {
                    detectPhase(text);
                    if (!emailCapturedRef.current) {
                        checkForCapturePrompt(text);
                    }
                }
                if (role === 'user') {
                    checkDistress(text);
                    setCallState('user-speaking');
                    setTimeout(() => setCallState('active'), 500);
                }
            }
        });

        vapi.on('error', (error: Error) => {
            if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
            console.error('VAPI error:', error);
            const msg = error?.message || JSON.stringify(error) || '';
            const isNormalEnd = msg.includes('Meeting has ended') || msg.includes('"msg":"Meeting has ended"') || msg.includes('ejected');
            if (isNormalEnd) {
                setTranscript(prev => {
                    if (prev.length < 2) {
                        setErrorMessage('The voice session could not connect. Please check your microphone permissions and internet connection, then try again.');
                        setCallState('idle');
                        setHasStarted(false);
                    } else {
                        setCallState('ended');
                    }
                    return prev;
                });
                return;
            }
            setErrorMessage('We encountered a connection error. Please try again.');
            setCallState('idle');
            setHasStarted(false);
        });

        try {
            const res = await fetch('/api/get-vapi-assistant');
            const data = await res.json();
            if (!res.ok || !data.assistantId) {
                throw new Error(data.error || data.details?.message || 'Could not get VAPI assistant ID');
            }
            await vapi.start(data.assistantId);
        } catch (err) {
            if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
            console.error('Failed to start VAPI call:', err);
            const msg = err instanceof Error ? err.message : JSON.stringify(err);
            setErrorMessage(`Failed to start call: ${msg}`);
            setCallState('idle');
            setHasStarted(false);
        }
    }, [detectPhase, checkDistress, checkForCapturePrompt, emailCaptured]);

    const handleBeginClick = useCallback(() => {
        startCall();
    }, [startCall]);

    const handleEarlyCaptureSubmit = useCallback(async (e: React.FormEvent) => {
        e.preventDefault();
        if (!earlyName.trim() || !earlyEmail.trim()) {
            setEarlyError('Please enter both your name and email.');
            return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(earlyEmail)) {
            setEarlyError('Please enter a valid email address.');
            return;
        }
        setEarlySubmitting(true);

        const fn = earlyName.trim();
        const em = earlyEmail.trim();

        setCapturedFirstName(fn);
        setCapturedEmail(em);
        setEmailCaptured(true);
        emailCapturedRef.current = true;

        if (typeof window !== 'undefined') {
            localStorage.setItem('captured_email', em);
            localStorage.setItem('captured_firstName', fn);
        }

        try {
            await fetch('/api/submit-lead', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    firstName: fn,
                    email: em,
                    sessionId,
                    sessionTranscript: '',
                    completedAt: new Date().toISOString(),
                    tags: ['session-in-progress'],
                }),
            });
        } catch (err) {
            console.warn('mid-session submit-lead failed:', err);
        }

        // Tell VAPI the user has submitted, then have the assistant briefly
        // acknowledge and continue. The acknowledgement text must NOT contain
        // phrases like "send your report" or "your email" because those
        // re-trigger the capture-prompt regex and re-open the form.
        if (vapiRef.current) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const v = vapiRef.current as any;
            const ackText = `Got it, ${fn}. After we finish, you'll choose which report you want. Let's keep going.`;
            try {
                if (typeof v.send === 'function') {
                    v.send({
                        type: 'add-message',
                        message: {
                            role: 'system',
                            content: `The user submitted their first name (${fn}) and contact info via the on-screen form. After the session ends, they will choose which report tier they want (First Light $7 or Deep Dive $97). Do NOT promise to send a report. Just briefly acknowledge by first name and continue with the next question.`,
                        },
                    });
                }
            } catch (err) { console.warn('add-message failed:', err); }
            try {
                if (typeof v.say === 'function') {
                    v.say(ackText, false);
                } else if (typeof v.send === 'function') {
                    v.send({ type: 'say', content: ackText, endCallAfterSpoken: false });
                }
            } catch (err) { console.warn('say failed:', err); }
        }

        setShowEarlyCapture(false);
        setEarlySubmitting(false);
    }, [earlyName, earlyEmail, sessionId]);

    const handleTryAgain = useCallback(() => {
        setConnectionTimedOut(false);
        setErrorMessage(null);
        setHasStarted(false);
    }, []);

    const endCall = useCallback(() => {
        if (connectionTimeoutRef.current) clearTimeout(connectionTimeoutRef.current);
        if (vapiRef.current) {
            vapiRef.current.stop();
        }
        setCallState('ended');
    }, []);

    const toggleMute = useCallback(() => {
        if (vapiRef.current) {
            const newMuted = !isMuted;
            vapiRef.current.setMuted(newMuted);
            setIsMuted(newMuted);
        }
    }, [isMuted]);

    const overallProgress = Math.round((currentPhaseIndex / (PHASE_LABELS.length - 1)) * 100);

    if (!hasStarted) {
        return (
            <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-800 flex items-center justify-center px-4 py-12">
                <div className="max-w-2xl w-full text-center">
                    <div className="relative inline-flex items-center justify-center mb-8">
                        <div
                            className="w-24 h-24 rounded-full flex items-center justify-center"
                            style={{
                                background: 'radial-gradient(circle at 40% 40%, #fbbf24, #d97706, #92400e)',
                                boxShadow: '0 0 60px rgba(245, 158, 11, 0.3)',
                            }}
                        >
                            <svg className="w-10 h-10 text-white/90" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                            </svg>
                        </div>
                    </div>

                    <div className="mb-8 max-w-md mx-auto">
                        <p className="text-slate-400 text-xs mb-2">A personal welcome from Pamela</p>
                        <div className="relative rounded-2xl overflow-hidden border border-slate-700 shadow-2xl" style={{ aspectRatio: '16 / 9' }}>
                            <iframe
                                src="https://drive.google.com/file/d/1mMv2Zh_ML1LkOvbuFUA_xAOmRWVOO4tS/preview"
                                allow="autoplay"
                                allowFullScreen
                                className="absolute inset-0 w-full h-full"
                                title="A personal welcome from Pamela"
                            />
                        </div>
                    </div>

                    <h1 className="text-4xl font-light text-white mb-3 tracking-tight">The Invisible Rule</h1>
                    <p className="text-xl text-amber-300/90 mb-3">Your unconscious operating system — made visible.</p>
                    <p className="text-slate-400 mb-10 leading-relaxed max-w-lg mx-auto">
                        A guided voice conversation to find the survival strategy formed in childhood that now runs your adult life on autopilot.
                    </p>

                    <div className="bg-slate-800/60 border border-slate-700/50 backdrop-blur-sm rounded-2xl p-8 mb-8 text-left">
                        <h3 className="text-white font-medium mb-5 text-sm uppercase tracking-widest text-center">What to expect</h3>
                        <ul className="space-y-4">
                            {[
                                ['🎤️', 'A guided voice conversation - one question at a time'],
                                ['⏱️', '30 to 60 minutes to complete the full process'],
                                ['📄', 'You will have an opportunity to get a personalized report with details about Your Invisible Rule'],
                                ['🔒', 'Private, confidential, and judgment-free'],
                            ].map(([icon, text]) => (
                                <li key={text} className="flex items-start gap-3 text-slate-300">
                                    <span className="text-lg leading-none mt-0.5">{icon}</span>
                                    <span>{text}</span>
                                </li>
                            ))}
                        </ul>
                    </div>

                    {errorMessage && (
                        <div className="mb-4 bg-red-900/30 border border-red-700/50 rounded-xl p-4 text-red-300 text-sm text-left">
                            <p className="font-medium mb-1">Error</p>
                            <p>{errorMessage}</p>
                            {connectionTimedOut && (
                                <button onClick={handleTryAgain} className="mt-3 px-4 py-2 bg-red-800/50 hover:bg-red-800 border border-red-600 rounded-lg text-red-200 text-sm transition-colors">
                                    Try Again
                                </button>
                            )}
                        </div>
                    )}

                    <button
                        onClick={handleBeginClick}
                        className="w-full py-5 px-8 rounded-2xl text-slate-900 font-semibold text-lg transition-all duration-300 hover:scale-105 active:scale-95"
                        style={{
                            background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                            boxShadow: '0 8px 32px rgba(245, 158, 11, 0.3)',
                        }}
                    >
                        Begin Voice Session
                    </button>

                    <div className="mt-16 mb-10">
                        <p className="text-amber-400 text-xs font-bold uppercase tracking-[0.2em] mb-2">REAL PEOPLE. REAL SHIFTS.</p>
                        <p className="text-slate-400 text-base">Hear what happened when others met their Invisible Rule.</p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-10 text-left">
                        {[
                            { quote: 'It felt like Pamela was in the room with me', videoId: '1CeGehBRDcNZ1pcS4Gu_TQsFYUWtv2O0q', thumbId: '1iZdEbQCrWKkebFSumLh4ASh1TZjHhL8M' },
                            { quote: 'I went from Skeptic to Believer', videoId: '1FVMlZvq38zcS2agc998kncYjUB9JhLgc', thumbId: '1Hg9jVE8Mi6rHn8qhPO-ObCBH_vH7Q051' },
                            { quote: 'I finally broke my patterns', videoId: '1WZiZjSud2omfiNYyJlVbhFhR3-XUe2Zs', thumbId: '1qVfyzFE1nizjodNYPMluAeqA3GbSTxzx' },
                            { quote: 'The Invisible Rule that changed my confidence forever', videoId: '1kE53Nm43eCiZtHMqznKHc9dgvgUAh-Wf', thumbId: '1lsIQkQr9aaR4lU6g1SioKtmcjc6IZg9S' },
                        ].map((t, i) => (
                            <div
                                key={i}
                                className="bg-slate-900/60 border border-amber-500/20 rounded-2xl overflow-hidden flex flex-col"
                            >
                                <div className="relative w-full" style={{ aspectRatio: '16 / 9' }}>
                                    {playingTestimonial === i ? (
                                        <iframe
                                            src={`https://drive.google.com/file/d/${t.videoId}/preview`}
                                            allow="autoplay"
                                            allowFullScreen
                                            className="absolute inset-0 w-full h-full"
                                            title={t.quote}
                                        />
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => setPlayingTestimonial(i)}
                                            className="absolute inset-0 w-full h-full group"
                                            aria-label={`Play testimonial: ${t.quote}`}
                                        >
                                            <img
                                                src={`https://drive.google.com/thumbnail?id=${t.thumbId}&sz=w800`}
                                                alt={t.quote}
                                                className="w-full h-full object-cover"
                                            />
                                            <div className="absolute inset-0 bg-black/30 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                                                <div className="w-16 h-16 rounded-full bg-amber-500/95 group-hover:bg-amber-400 flex items-center justify-center shadow-2xl transition-colors">
                                                    <svg className="w-7 h-7 text-slate-900 ml-1" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                                        <path d="M8 5v14l11-7z" />
                                                    </svg>
                                                </div>
                                            </div>
                                        </button>
                                    )}
                                </div>
                                <p className="text-slate-200 text-[15px] leading-relaxed italic p-5">&ldquo;{t.quote}&rdquo;</p>
                            </div>
                        ))}
                    </div>

                    <button
                        onClick={handleBeginClick}
                        className="w-full py-5 px-8 rounded-2xl text-slate-900 font-semibold text-lg transition-all duration-300 hover:scale-105 active:scale-95"
                        style={{
                            background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                            boxShadow: '0 8px 32px rgba(245, 158, 11, 0.3)',
                        }}
                    >
                        Begin Voice Session
                    </button>

                    <p className="text-slate-600 text-xs mt-5 leading-relaxed">
                        Make sure your microphone is enabled. This is pattern-mapping work, not therapy.<br />
                        If you are in crisis, please contact a mental health professional.
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-slate-950 flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800/60">
                <div className="flex items-center gap-3">
                    <div
                        className="w-7 h-7 rounded-full flex items-center justify-center"
                        style={{ background: 'radial-gradient(circle, #fbbf24, #d97706)' }}
                    >
                        <span className="text-slate-900 text-xs font-bold">IR</span>
                    </div>
                    <span className="text-white/80 font-medium text-sm">The Invisible Rule</span>
                </div>
                <div className="flex items-center gap-4">
                    {callState !== 'idle' && callState !== 'connecting' && (
                        <span className="text-slate-500 text-sm font-mono">{formatDuration(callDuration)}</span>
                    )}
                    <div className="text-right">
                        <div className="text-slate-500 text-xs mb-1">{PHASE_LABELS[currentPhaseIndex]}</div>
                        <div className="w-28 bg-slate-800 rounded-full h-1">
                            <div
                                className="bg-amber-500 h-1 rounded-full transition-all duration-700"
                                style={{ width: `${overallProgress}%` }}
                            />
                        </div>
                    </div>
                </div>
            </div>

            <div className="flex-1 flex flex-col items-center justify-center px-4 py-8">
                {callState !== 'ended' && <VoiceOrb state={callState} volumeLevel={volumeLevel} />}

                <div className="mt-8 text-center max-w-xl">
                    {callState === 'connecting' && <p className="text-slate-400 text-lg animate-pulse">Connecting...</p>}
                    {callState === 'active' && <p className="text-slate-500 text-base">Listening...</p>}
                    {callState === 'ai-speaking' && <p className="text-amber-400/80 text-base">Speaking</p>}
                    {callState === 'user-speaking' && <p className="text-blue-400/80 text-base">I&apos;m listening</p>}
                    {callState === 'ended' && !showPricing && !showEarlyCapture && isProcessingReport && (
                        <div className="text-center px-4">
                            <div className="w-16 h-16 mx-auto mb-6 rounded-full flex items-center justify-center"
                                style={{ background: 'radial-gradient(circle at 40% 40%, #fbbf24, #d97706)' }}>
                                <div className="w-8 h-8 border-2 border-slate-900/60 border-t-transparent rounded-full animate-spin" />
                            </div>
                            <h2 className="text-3xl md:text-4xl font-light text-white mb-4 tracking-tight">
                                Your report is being prepared...
                            </h2>
                            <p className="text-slate-300 text-lg leading-relaxed mb-3">
                                This takes a few minutes.
                            </p>
                            <p className="text-slate-400 text-base leading-relaxed max-w-md mx-auto">
                                Check your email shortly. You can close this window.
                                {capturedEmail && (<><br/>Sending to <span className="text-amber-400">{capturedEmail}</span>.</>)}
                            </p>
                        </div>
                    )}
                    {callState === 'ended' && !showPricing && !showEarlyCapture && !isProcessingReport && (
                        <div className="text-center px-4">
                            <h2 className="text-2xl md:text-3xl font-light text-white mb-3 tracking-tight">
                                Beautiful work.
                            </h2>
                            <p className="text-slate-400 text-base leading-relaxed max-w-md mx-auto">
                                Your Invisible Rule has been mapped. In a moment we will show you how to receive it.
                            </p>
                        </div>
                    )}
                </div>

                {showTranscript && transcript.length > 0 && callState !== 'ended' && (
                    <div
                        ref={transcriptRef}
                        className="mt-8 w-full max-w-lg h-48 overflow-y-auto bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-2"
                    >
                        {transcript.map((entry, i) => (
                            <div
                                key={i}
                                className={`text-sm ${entry.role === 'user' ? 'text-slate-300 text-right' : 'text-slate-400 text-left'}`}
                            >
                                <span className={`inline-block px-3 py-1.5 rounded-xl max-w-[85%] ${
                                    entry.role === 'user' ? 'bg-slate-700' : 'bg-slate-800'
                                }`}>
                                    {entry.text}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {callState !== 'idle' && callState !== 'ended' && (
                <div className="pb-12 flex items-center justify-center gap-6 flex-wrap">
                    <button
                        onClick={() => setShowTranscript(v => !v)}
                        className="w-12 h-12 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-center transition-colors"
                        title="Toggle transcript"
                    >
                        <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                    </button>

                    <button
                        onClick={toggleMute}
                        className={`w-14 h-14 rounded-full border flex items-center justify-center transition-all ${
                            isMuted ? 'bg-red-900/40 border-red-700 hover:bg-red-900/60' : 'bg-slate-800 border-slate-700 hover:bg-slate-700'
                        }`}
                        title={isMuted ? 'Unmute' : 'Mute'}
                    >
                        {isMuted ? (
                            <svg className="w-6 h-6 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                            </svg>
                        ) : (
                            <svg className="w-6 h-6 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                            </svg>
                        )}
                    </button>

                    {!emailCaptured && (
                        <button
                            onClick={() => setShowEarlyCapture(true)}
                            className="px-5 h-14 rounded-full bg-amber-500 hover:bg-amber-400 flex items-center justify-center transition-all hover:scale-105 active:scale-95 text-slate-900 font-semibold text-sm shadow-lg"
                            title="Enter your name and email so you can choose your report after we finish"
                        >
                            Save my contact info
                        </button>
                    )}
                    {emailCaptured && (
                        <div className="px-4 h-14 rounded-full bg-emerald-900/40 border border-emerald-700/50 flex items-center justify-center text-emerald-300 text-sm font-medium" title="Email saved">
                            ✓ Email saved
                        </div>
                    )}

                    <button
                        onClick={endCall}
                        className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-500 flex items-center justify-center transition-all hover:scale-105 active:scale-95"
                        title="End session"
                    >
                        <svg className="w-6 h-6 text-white" fill="currentColor" viewBox="0 0 24 24">
                            <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z"/>
                        </svg>
                    </button>
                </div>
            )}

            {showSafety && <SafetyModal onClose={() => setShowSafety(false)} />}

            {showEarlyCapture && (
                <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 px-4">
                    <div className="relative bg-slate-800 border border-slate-700 rounded-2xl max-w-lg w-full p-8">
                        <div className="text-center mb-6">
                            <div className="w-12 h-12 bg-amber-500 rounded-full mx-auto mb-4 flex items-center justify-center">
                                <svg className="w-6 h-6 text-slate-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 12a4 4 0 11-8 0 4 4 0 018 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.207" />
                                </svg>
                            </div>
                            <h2 className="text-2xl font-light text-white mb-2">Almost there — let&apos;s get your contact info.</h2>
                            <p className="text-slate-400 leading-relaxed">
                                Enter your first name and email. After we finish, you&apos;ll choose which report you want.
                            </p>
                        </div>

                        <form onSubmit={handleEarlyCaptureSubmit} className="space-y-4">
                            <div>
                                <label className="block text-slate-300 text-sm mb-2">First Name</label>
                                <input
                                    type="text"
                                    value={earlyName}
                                    onChange={e => setEarlyName(e.target.value)}
                                    placeholder="Your first name"
                                    className="w-full bg-slate-700 text-white placeholder-slate-400 border border-slate-600 rounded-xl px-4 py-3 focus:outline-none focus:border-amber-500 transition-colors"
                                />
                            </div>
                            <div>
                                <label className="block text-slate-300 text-sm mb-2">Email Address</label>
                                <input
                                    type="email"
                                    value={earlyEmail}
                                    onChange={e => setEarlyEmail(e.target.value)}
                                    placeholder="your@email.com"
                                    className="w-full bg-slate-700 text-white placeholder-slate-400 border border-slate-600 rounded-xl px-4 py-3 focus:outline-none focus:border-amber-500 transition-colors"
                                />
                            </div>

                            {earlyError && <p className="text-red-400 text-sm">{earlyError}</p>}

                            <button
                                type="submit"
                                disabled={earlySubmitting}
                                className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-900 font-semibold py-4 rounded-xl transition-all duration-200 hover:scale-105 disabled:hover:scale-100"
                            >
                                {earlySubmitting ? 'Saving...' : 'Save and continue'}
                            </button>
                            <p className="text-center text-slate-500 text-xs">
                                No spam. No selling your data.
                            </p>
                        </form>

                        {/* Only show close (X) DURING an active call so the user
                            can hide it and get back to voice; after the call
                            has ended and we still don't have their email, the
                            user has to submit the form or they will never see
                            their report. Removing the escape hatch prevents
                            the "Beautiful work" dead-end. */}
                        {callState !== 'ended' && (
                          <button
                              onClick={() => setShowEarlyCapture(false)}
                              className="absolute top-4 right-4 text-slate-500 hover:text-slate-300"
                              aria-label="Close"
                          >
                              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                              </svg>
                          </button>
                        )}
                    </div>
                </div>
            )}

            {showPricing && (
                <div className="fixed inset-0 z-50 overflow-y-auto">
                    <PricingScreen
                        onSelectTier={(tier, coupon) => {
                            setSelectedTier(tier);
                            setShowPricing(false);
                            if (capturedEmail && capturedFirstName) {
                                handleLeadSubmit(capturedFirstName, capturedEmail, tier, coupon);
                            }
                        }}
                    />
                </div>
            )}
        </div>
    );
}
