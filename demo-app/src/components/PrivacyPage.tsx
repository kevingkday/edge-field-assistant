import React from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { SiteLayout } from './SiteLayout';

interface PrivacyPageProps {
  onNavigate: (path: string) => void;
}

export const PrivacyPage: React.FC<PrivacyPageProps> = ({ onNavigate }) => {
  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <SiteLayout activePath="/privacy" onNavigate={onNavigate}>
      <div className="doc-header">
        <div className="landing-eyebrow" style={{ alignSelf: 'flex-start' }}>
          <Lock size={12} />
          <span>PRIVACY POLICY</span>
        </div>
        <h1>Privacy Policy</h1>
        <p className="doc-lead">
          TwinRover is engineered for local-first data sovereignty. This policy explains clearly
          what stays on your device, what optional features transmit data, and how Ocean Falls
          Technology Corp. handles any information you choose to share.
        </p>
        <div className="doc-meta">
          Effective Date: December 7, 2026 • Operator: Ocean Falls Technology Corp. (British
          Columbia, Canada)
        </div>
      </div>

      <div className="doc-callout doc-callout-emerald">
        <div className="doc-callout-title">
          <ShieldCheck size={16} style={{ color: 'var(--lp-emerald)' }} />
          <span>Plain-English Privacy Promise</span>
        </div>
        <p>
          By default, your photos, camera frames, voice transcripts, checklists, and exported
          reports are processed <strong>100% locally on your own device</strong> and are{' '}
          <strong>never uploaded</strong> to Ocean Falls or third-party AI cloud APIs. We only
          receive information when you explicitly choose to send it (such as submitting feedback or
          requesting a team demo).
        </p>
      </div>

      <article className="legal-card">
        <section className="legal-section">
          <h2>1. Who We Are</h2>
          <p>
            TwinRover (<strong>twinrover.com</strong>) is operated by{' '}
            <strong>Ocean Falls Technology Corp.</strong>, based in British Columbia, Canada. If you
            have questions about this Privacy Policy or your data, you can reach us through{' '}
            <a href="https://www.oceanfalls.com" target="_blank" rel="noopener noreferrer">
              oceanfalls.com
            </a>
            .
          </p>
        </section>

        <section className="legal-section">
          <h2>2. Data That Stays on Your Device (Zero Cloud Egress)</h2>
          <p>
            When you use the TwinRover Edge Sandbox (<code>/app</code>) or embedded widget in its
            default local WebGPU mode:
          </p>
          <ul>
            <li>
              <strong>Photos &amp; Camera Frames:</strong> Downscaled and evaluated locally in your
              browser&apos;s Web Worker memory. Images are not transmitted to our servers.
            </li>
            <li>
              <strong>Voice &amp; Text Notes:</strong> Processed locally to populate your checklist
              state. Note that if you use your browser&apos;s built-in Web Speech dictation, speech
              recognition behavior is governed by your browser vendor (e.g., Chrome/Edge/OS
              dictation settings).
            </li>
            <li>
              <strong>AI Model Weights:</strong> Downloaded into your browser&apos;s private Origin
              Private File System (OPFS) so inference runs offline.
            </li>
            <li>
              <strong>Local Preferences &amp; Drafts:</strong> Theme preferences, selected model ID,
              local custom schemas, and any offline-queued forms are stored locally in your
              browser&apos;s <code>localStorage</code>.
            </li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>3. Information We Collect When You Use Optional Features</h2>
          <p>
            Data is only transmitted off your device when you actively use one of the following
            optional features:
          </p>
          <ul>
            <li>
              <strong>Tester Feedback (<code>/api/feedback</code>):</strong> If you submit the
              Feedback drawer, we collect your rating, written message, optional email address, and
              strictly whitelisted non-sensitive technical diagnostics (browser user agent, WebGPU
              availability, approximate device memory, active schema ID, and last inference latency
              in milliseconds). Photos, audio, and field transcripts are never included.
            </li>
            <li>
              <strong>MicroNode Team Demo Requests:</strong> If you submit the MicroNode Team
              Upgrade form, we collect your name, company/organization, work email, and team size
              and send them to <code>oceanfalls.com/api/lead</code> (or queue them locally in your
              browser if you are offline) so we can respond to your inquiry.
            </li>
            <li>
              <strong>Custom Schemas &amp; Model Registry Sync (<code>/api/schemas</code>,{' '}
              <code>/api/models</code>):</strong> If you create or sync custom workflow schemas or
              model registry URLs in Studio mode, those JSON definitions are stored in our
              Cloudflare D1/KV backend for that deployment. Do not include personal or confidential
              client data inside shared schema templates.
            </li>
            <li>
              <strong>Model Download Proxy (<code>/api/model-proxy</code>):</strong> When
              downloading a model through the optional proxy route, our Cloudflare Worker streams
              the requested public HTTPS model file to your browser without caching user capture
              data.
            </li>
            <li>
              <strong>User-Configured Remote Endpoint / MicroNode:</strong> If you manually enter a
              custom remote vision endpoint URL in Settings/Telemetry or connect to a private Ocean
              Falls MicroNode, capture requests are routed solely to the endpoint you specify.
            </li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>4. Website Analytics &amp; Hosting Logs</h2>
          <p>
            The TwinRover website loads Google Tag Manager (<code>GTM-N8NNF7D9</code>) to measure
            general site traffic and page visits (such as landing page visits and sandbox launches).
            We do not send photos, voice notes, or checklist contents to analytics services. Standard
            edge network infrastructure (Cloudflare) may temporarily process IP addresses and HTTP
            request metadata to deliver the site securely and prevent abuse.
          </p>
        </section>

        <section className="legal-section">
          <h2>5. How We Use Information &amp; Data Sharing</h2>
          <p>We use voluntarily submitted information solely to:</p>
          <ul>
            <li>Respond to your MicroNode demo requests and support inquiries.</li>
            <li>Diagnose compatibility issues and improve TwinRover&apos;s performance.</li>
            <li>Operate and secure the optional schema and model registry APIs.</li>
          </ul>
          <p>
            We do <strong>not</strong> sell your personal information, and we do not use your field
            captures to train AI models.
          </p>
        </section>

        <section className="legal-section">
          <h2>6. Canadian Privacy Alignment &amp; Sovereign Deployments</h2>
          <p>
            Ocean Falls Technology Corp. operates in British Columbia, Canada, and designs its
            software in alignment with Canadian privacy standards (BC PIPA and PIPEDA). For public
            sector, Indigenous, and regulated enterprise teams requiring strict BC FIPPA or OCAP®
            data residency guarantees, we offer dedicated on-premise and BC-hosted{' '}
            <strong>Ocean Falls MicroNode</strong> deployments governed by separate enterprise
            agreements.
          </p>
        </section>

        <section className="legal-section">
          <h2>7. Your Choices &amp; Deleting Your Data</h2>
          <ul>
            <li>
              <strong>Delete Local AI Models &amp; Data:</strong> Open <strong>Settings / Telemetry</strong>{' '}
              in the Edge Sandbox to remove cached OPFS model files, or clear site data in your
              browser settings to remove all local schemas, preferences, and caches.
            </li>
            <li>
              <strong>Request Deletion of Submitted Info:</strong> If you previously submitted
              feedback or a MicroNode demo inquiry and would like your contact details deleted,
              contact us via{' '}
              <a href="https://www.oceanfalls.com" target="_blank" rel="noopener noreferrer">
                oceanfalls.com
              </a>
              .
            </li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>8. Changes to This Policy</h2>
          <p>
            We may update this Privacy Policy as TwinRover evolves. When we do, we will update the
            Effective Date at the top of this page. For additional architectural details, see our{' '}
            <a href="/faq" onClick={(e) => handleLinkClick(e, '/faq')}>
              FAQ
            </a>{' '}
            or the{' '}
            <a
              href="https://www.oceanfalls.com/security-brief.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              Ocean Falls Security Brief
            </a>
            .
          </p>
        </section>
      </article>
    </SiteLayout>
  );
};
