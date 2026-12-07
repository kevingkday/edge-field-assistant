import React from 'react';
import { ArrowRight, ChevronDown, HelpCircle, ShieldCheck } from 'lucide-react';
import { SiteLayout } from './SiteLayout';

interface FaqPageProps {
  onNavigate: (path: string) => void;
}

interface FaqItem {
  question: string;
  answer: React.ReactNode;
  defaultOpen?: boolean;
}

interface FaqGroup {
  title: string;
  items: FaqItem[];
}

export const FaqPage: React.FC<FaqPageProps> = ({ onNavigate }) => {
  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  const faqGroups: FaqGroup[] = [
    {
      title: 'The Basics & Purpose',
      items: [
        {
          question: 'What is TwinRover, in simple terms?',
          defaultOpen: true,
          answer: (
            <>
              <p>
                TwinRover is a private, offline field assistant that runs right inside your web
                browser—no app store download or cloud account required.
              </p>
              <p>
                You take a photo (like an electrical panel, a roof, a gauge, or a business card)
                and speak a quick note out loud. TwinRover&apos;s built-in AI looks at the photo,
                listens to your note, and automatically fills out a clean, structured checklist for
                you—even in airplane mode or a basement with zero cell reception.
              </p>
            </>
          ),
        },
        {
          question: 'What problem does it solve?',
          defaultOpen: true,
          answer: (
            <>
              <p>
                Field work usually means juggling messy camera rolls, scribbled notes, and hours of
                re-typing data back at the office. Most AI tools that try to help require sending
                your private photos and client recordings over the internet to third-party cloud
                servers—which fails when you have no signal and raises serious privacy concerns.
              </p>
              <p>
                TwinRover fixes both problems: the AI runs directly on your own phone or laptop, so
                it works anywhere and your captures stay private by default.
              </p>
            </>
          ),
        },
        {
          question: 'Who is TwinRover built for?',
          answer: (
            <ul>
              <li>
                <strong>Property &amp; Insurance Inspectors:</strong> Walk a site, snap systems and
                hazards, dictate observations hands-free, and export a structured inspection report.
              </li>
              <li>
                <strong>Facility, Safety &amp; Maintenance Teams:</strong> Capture equipment plates,
                gauges, and red flags in mechanical rooms or remote sites without Wi-Fi.
              </li>
              <li>
                <strong>Brokers, Sales &amp; Field Reps:</strong> Scan business cards or document
                headers and speak immediate follow-up notes into clean contact records.
              </li>
              <li>
                <strong>Anyone Taking Voice &amp; Photo Notes:</strong> Turn messy spoken thoughts
                into organized summaries, action items, and dates.
              </li>
              <li>
                <strong>Software Teams:</strong> Embed TwinRover&apos;s offline AI widget directly
                into an existing website, CRM, or municipal portal in just a few lines of HTML.
              </li>
            </ul>
          ),
        },
      ],
    },
    {
      title: 'How Offline AI Works',
      items: [
        {
          question: 'How can AI work with zero internet connection?',
          answer: (
            <>
              <p>
                Modern phones and laptops have built-in graphics chips (GPUs) powerful enough to
                run compact AI models locally. TwinRover uses a browser technology called{' '}
                <strong>WebGPU</strong> to run an open-weights multimodal AI model (Gemma 4) right
                on your device&apos;s own hardware.
              </p>
              <p>
                Once the model is saved in your browser, TwinRover doesn&apos;t need the internet at
                all—you can literally turn on Airplane Mode and keep capturing photos and notes.
              </p>
            </>
          ),
        },
        {
          question: 'Why is there a one-time download, and how does storage work?',
          answer: (
            <>
              <p>
                Before your first offline session, TwinRover downloads the AI model file once and
                saves it in your browser&apos;s private local storage (called OPFS, or Origin
                Private File System).
              </p>
              <p>
                The download happens in resumable chunks, so if you switch apps or lose Wi-Fi
                midway, it picks up right where it left off. You can remove the cached model file
                at any time inside <strong>Settings / Telemetry</strong> to free up disk space.
              </p>
            </>
          ),
        },
        {
          question: 'What phones, computers, and browsers are supported?',
          answer: (
            <>
              <p>
                For 100% local on-device AI, you need a modern browser with WebGPU support (such as
                Google Chrome or Microsoft Edge on desktop or Android) and roughly 4 GB or more of
                device memory.
              </p>
              <p>
                Using an older phone or a browser without WebGPU? You can still explore the
                interface, or connect TwinRover to a private{' '}
                <strong>Ocean Falls MicroNode</strong> (or your own remote vision endpoint) as an
                automatic fallback.
              </p>
            </>
          ),
        },
        {
          question: 'What are "Workflows" or "Schemas"?',
          answer: (
            <>
              <p>
                A workflow (or schema) is simply a checklist template that tells the AI what to
                look for and what fields to fill out. TwinRover includes ready-to-use starter
                workflows for property inspections, business card OCR, and voice notes.
              </p>
              <p>
                On desktop, you can switch to <strong>Studio</strong> mode to customize existing
                checklists or build your own JSON workflow from scratch for any industry.
              </p>
            </>
          ),
        },
      ],
    },
    {
      title: 'Privacy & Data Safety',
      items: [
        {
          question: 'Do my photos or voice recordings ever leave my device?',
          answer: (
            <>
              <p>
                <strong>No—not during local offline use.</strong> When TwinRover runs on your
                device&apos;s WebGPU, your photos, voice transcripts, checklists, and exported JSON
                files stay 100% on your device. Zero capture bytes are sent to Ocean Falls or any
                public cloud AI API.
              </p>
              <p>
                Data only leaves your device if you explicitly choose an optional feature—such as
                submitting tester feedback, requesting a MicroNode team demo, syncing a custom
                schema, or connecting your own remote endpoint. See our{' '}
                <a href="/privacy" onClick={(e) => handleLinkClick(e, '/privacy')}>
                  Privacy Policy
                </a>{' '}
                for the full breakdown.
              </p>
            </>
          ),
        },
        {
          question: 'Should I double-check the AI output?',
          answer: (
            <p>
              Yes. Like all AI tools, TwinRover is designed to save you time on note-taking and
              data entry—not to replace professional judgment. Always review extracted numbers,
              safety observations, and contact details before filing an official inspection,
              underwriting decision, or legal record.
            </p>
          ),
        },
      ],
    },
    {
      title: 'Free Sandbox vs. MicroNode & Embedding',
      items: [
        {
          question: 'What is the difference between the Free Edge Sandbox and Ocean Falls MicroNode?',
          answer: (
            <ul>
              <li>
                <strong>TwinRover Edge (Free Sandbox):</strong> Free for individual use and
                evaluation. Runs 100% locally on your device with built-in starter workflows and
                one-click JSON export.
              </li>
              <li>
                <strong>Ocean Falls MicroNode (Managed Team &amp; Enterprise):</strong> A private
                on-premise or British Columbia-hosted sovereign server for teams. Adds multi-device
                sync, shared audit trails, automatic fallback for older/low-RAM phones, and private
                search across 100+ page internal PDFs (bylaws, SOPs, underwriting manuals).
              </li>
            </ul>
          ),
        },
        {
          question: 'Can we embed TwinRover into our own website or CRM?',
          answer: (
            <p>
              Yes. TwinRover includes a standalone <code>widget.js</code> script that lets
              developers drop the offline edge assistant into any existing web app or form in about
              5 lines of HTML. You can test it live on the{' '}
              <a href="/embed-demo.html">CRM Embed Demo</a> page.
            </p>
          ),
        },
      ],
    },
  ];

  return (
    <SiteLayout activePath="/faq" onNavigate={onNavigate}>
      <div className="doc-header">
        <div className="landing-eyebrow" style={{ alignSelf: 'flex-start' }}>
          <HelpCircle size={12} />
          <span>PLAIN-ENGLISH GUIDE &amp; FAQ</span>
        </div>
        <h1>How TwinRover Works</h1>
        <p className="doc-lead">
          New to offline AI? Here is a straightforward, jargon-free explanation of what TwinRover
          does, why it runs directly on your device, and how to try it in under two minutes.
        </p>
      </div>

      {/* Plain-English Summary Callout */}
      <div className="doc-callout doc-callout-emerald">
        <div className="doc-callout-title">
          <ShieldCheck size={16} style={{ color: 'var(--lp-emerald)' }} />
          <span>The Short Version</span>
        </div>
        <p>
          TwinRover turns your phone or laptop into a private field notebook that can{' '}
          <strong>see photos</strong> and <strong>understand your voice</strong>—turning them into
          clean checklists and structured data <strong>without sending anything to the cloud</strong>{' '}
          and <strong>without needing cell service</strong>.
        </p>
      </div>

      {/* 4-Step Plain-English Walkthrough */}
      <section className="faq-group">
        <h2 className="faq-group-title">How It Works in 4 Simple Steps</h2>
        <div className="doc-steps-grid">
          <div className="doc-step-card">
            <div className="doc-step-num">1</div>
            <div>
              <h3>Pick a Checklist</h3>
              <p>
                Open the Edge Sandbox and choose a starter workflow—like Property Inspection,
                Business Card OCR, or Voice Notes—or build your own.
              </p>
            </div>
          </div>

          <div className="doc-step-card">
            <div className="doc-step-num">2</div>
            <div>
              <h3>Download the AI Once</h3>
              <p>
                Tap to save the compact AI model into your browser&apos;s private storage. After
                that one-time download, it works completely offline.
              </p>
            </div>
          </div>

          <div className="doc-step-card">
            <div className="doc-step-num">3</div>
            <div>
              <h3>Snap Photos &amp; Talk</h3>
              <p>
                Take a photo or use a sample image, and speak your observations out loud. The AI
                processes both directly on your device&apos;s chip.
              </p>
            </div>
          </div>

          <div className="doc-step-card">
            <div className="doc-step-num">4</div>
            <div>
              <h3>Review &amp; Export</h3>
              <p>
                Watch checklist items fill in automatically with extracted details and red flags,
                then export your finished session as clean JSON.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Categorized FAQ Accordions */}
      {faqGroups.map((group) => (
        <section key={group.title} className="faq-group">
          <h2 className="faq-group-title">{group.title}</h2>
          <div className="faq-list">
            {group.items.map((item) => (
              <details key={item.question} className="faq-item" open={item.defaultOpen}>
                <summary className="faq-question">
                  <span>{item.question}</span>
                  <ChevronDown size={18} className="faq-chevron" />
                </summary>
                <div className="faq-answer">{item.answer}</div>
              </details>
            ))}
          </div>
        </section>
      ))}

      {/* Bottom CTA */}
      <div className="doc-cta-bar">
        <div>
          <h3>Ready to see it in action?</h3>
          <p>
            Launch the Free Edge Sandbox with sample test photos—no sign-up or credit card needed.
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <a
            href="/privacy"
            className="landing-btn landing-btn-secondary"
            onClick={(e) => handleLinkClick(e, '/privacy')}
          >
            Read Privacy Policy
          </a>
          <a
            href="/app"
            className="landing-btn landing-btn-primary"
            onClick={(e) => handleLinkClick(e, '/app')}
          >
            Launch Free Edge Sandbox <ArrowRight size={14} />
          </a>
        </div>
      </div>
    </SiteLayout>
  );
};
