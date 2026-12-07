import React from 'react';
import { FileText, ShieldCheck } from 'lucide-react';
import { SiteLayout } from './SiteLayout';

interface TermsPageProps {
  onNavigate: (path: string) => void;
}

export const TermsPage: React.FC<TermsPageProps> = ({ onNavigate }) => {
  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <SiteLayout activePath="/terms" onNavigate={onNavigate}>
      <div className="doc-header">
        <div className="landing-eyebrow" style={{ alignSelf: 'flex-start' }}>
          <FileText size={12} />
          <span>TERMS OF SERVICE</span>
        </div>
        <h1>Terms of Service</h1>
        <p className="doc-lead">
          These Terms of Service govern your access to and use of TwinRover (twinrover.com), the
          Free Edge Sandbox, and the embeddable demo widget provided by Ocean Falls Technology Corp.
        </p>
        <div className="doc-meta">
          Effective Date: December 7, 2026 • Governing Jurisdiction: British Columbia, Canada
        </div>
      </div>

      <div className="doc-callout">
        <div className="doc-callout-title">
          <ShieldCheck size={16} style={{ color: 'var(--lp-accent)' }} />
          <span>Key Points in Plain English</span>
        </div>
        <p>
          You own 100% of your photos, voice notes, and exported data. TwinRover&apos;s Free Edge
          Sandbox is provided &ldquo;as is&rdquo; for field capture and evaluation, and{' '}
          <strong>AI outputs must always be reviewed by a human</strong> before making safety,
          underwriting, compliance, or business decisions.
        </p>
      </div>

      <article className="legal-card">
        <section className="legal-section">
          <h2>1. Acceptance of Terms</h2>
          <p>
            By accessing or using <strong>twinrover.com</strong>, the TwinRover Edge Sandbox (
            <code>/app</code>), or the embeddable <code>widget.js</code> demo (collectively, the
            &ldquo;Service&rdquo;), you agree to be bound by these Terms of Service and our{' '}
            <a href="/privacy" onClick={(e) => handleLinkClick(e, '/privacy')}>
              Privacy Policy
            </a>
            . If you are using the Service on behalf of an organization, you represent that you have
            authority to bind that organization.
          </p>
          <p>
            Managed <strong>Ocean Falls MicroNode</strong> hardware, enterprise team deployments,
            and custom service-level agreements (SLAs) are governed by separate written commercial
            agreements with Ocean Falls Technology Corp.
          </p>
        </section>

        <section className="legal-section">
          <h2>2. Description of the Service</h2>
          <p>
            TwinRover is a browser-based, offline-capable multimodal field assistant that runs
            compact AI models locally on supported devices via WebGPU and browser storage (OPFS) to
            help convert photos and voice notes into structured JSON checklists. We may update,
            modify, or discontinue features of the free sandbox at any time.
          </p>
        </section>

        <section className="legal-section">
          <h2>3. AI Accuracy &amp; Mandatory Human Review</h2>
          <p>
            TwinRover uses automated machine learning models to interpret images, transcribe or
            summarize speech, and extract structured fields.{' '}
            <strong>AI outputs can be incomplete, inaccurate, or hallucinated.</strong>
          </p>
          <ul>
            <li>
              You are solely responsible for verifying all measurements, equipment ratings, safety
              hazards, contact details, and checklist entries before relying on them.
            </li>
            <li>
              The Service does not provide licensed engineering, electrical, legal, medical, or
              insurance underwriting advice and must not be used as the sole basis for life-safety
              or emergency decisions.
            </li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>4. Your Content &amp; Ownership</h2>
          <p>
            You retain full ownership of all photos, audio notes, custom workflow schemas, and
            exported JSON files you create using TwinRover. Because the Free Edge Sandbox runs
            locally on your device, you are responsible for backing up or exporting any session data
            you wish to keep—clearing your browser cache or storage may permanently delete local
            data.
          </p>
        </section>

        <section className="legal-section">
          <h2>5. Third-Party AI Models &amp; Open-Source Software</h2>
          <p>
            TwinRover enables your browser to download and run third-party open-weights AI models
            (such as Google Gemma 4 models packaged for LiteRT-LM) or custom model URLs that you
            supply. Your download and use of any third-party model is subject to that model
            provider&apos;s own license and terms of use (for example, the Gemma Terms of Use). You
            are responsible for ensuring you have the right to use any custom model URL you add.
          </p>
        </section>

        <section className="legal-section">
          <h2>6. Acceptable Use</h2>
          <p>When using the Service and its hosted APIs, you agree not to:</p>
          <ul>
            <li>Use the Service for any unlawful, harmful, or fraudulent purpose.</li>
            <li>
              Abuse, overload, or attempt to bypass security controls or authentication tokens on
              our hosted endpoints (including <code>/api/schemas</code>, <code>/api/models</code>,{' '}
              <code>/api/model-proxy</code>, and <code>/api/feedback</code>).
            </li>
            <li>
              Use the model download proxy to access private networks, unauthorized files, or
              non-model payloads.
            </li>
            <li>
              Upload sensitive personal information or confidential third-party data into public or
              shared schema templates.
            </li>
          </ul>
        </section>

        <section className="legal-section">
          <h2>7. Disclaimer of Warranties</h2>
          <p>
            THE FREE EDGE SANDBOX AND WEBSITE ARE PROVIDED ON AN &ldquo;AS IS&rdquo; AND &ldquo;AS
            AVAILABLE&rdquo; BASIS WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, OR
            STATUTORY, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
            PURPOSE, ACCURACY, AND NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL WORK
            ON ALL DEVICES OR BROWSERS, OR THAT IT WILL BE UNINTERRUPTED OR ERROR-FREE.
          </p>
        </section>

        <section className="legal-section">
          <h2>8. Limitation of Liability</h2>
          <p>
            TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, OCEAN FALLS TECHNOLOGY CORP. AND ITS
            DIRECTORS, OFFICERS, EMPLOYEES, AND PARTNERS SHALL NOT BE LIABLE FOR ANY INDIRECT,
            INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, PROFITS,
            REVENUE, OR BUSINESS OPPORTUNITY, ARISING OUT OF OR RELATED TO YOUR USE OF THE SERVICE,
            EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES. FOR THE FREE EDGE SANDBOX, OUR TOTAL
            AGGREGATE LIABILITY SHALL NOT EXCEED ONE HUNDRED CANADIAN DOLLARS (CAD $100).
          </p>
        </section>

        <section className="legal-section">
          <h2>9. Governing Law</h2>
          <p>
            These Terms are governed by and construed in accordance with the laws of the Province of
            British Columbia and the federal laws of Canada applicable therein, without regard to
            conflict-of-law principles. Any disputes arising under these Terms shall be resolved in
            the courts of British Columbia, Canada.
          </p>
        </section>

        <section className="legal-section">
          <h2>10. Changes &amp; Contact</h2>
          <p>
            We may revise these Terms from time to time by posting an updated version on this page
            with a new Effective Date. Continued use of the Service after changes take effect
            constitutes acceptance of the updated Terms. Questions may be directed to{' '}
            <strong>Ocean Falls Technology Corp.</strong> via{' '}
            <a href="https://www.oceanfalls.com" target="_blank" rel="noopener noreferrer">
              oceanfalls.com
            </a>
            .
          </p>
        </section>
      </article>
    </SiteLayout>
  );
};
