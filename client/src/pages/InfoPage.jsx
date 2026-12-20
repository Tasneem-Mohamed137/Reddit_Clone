import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

const PAGES = {
  rules: {
    title: 'Reddit Rules',
    intro: 'Core guidelines to keep communities respectful, useful, and safe.',
    sections: [
      { heading: 'Be respectful', body: 'Treat fellow members with respect. Harassment, hate speech, and personal attacks are not allowed.' },
      { heading: 'Stay on topic', body: 'Post content that fits the community you are sharing it in, and follow each community’s rules.' },
      { heading: 'No spam or manipulation', body: 'Do not flood feeds with duplicate posts, malicious links, or coordinated vote manipulation.' },
      { heading: 'Mark sensitive content', body: 'Use NSFW and Spoiler tags accurately so others can browse comfortably.' },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    intro: 'How this Reddit Clone handles your account and activity data.',
    sections: [
      { heading: 'Account information', body: 'We store your email address, username, display name, bio, avatar URL, and hashed password to operate your account.' },
      { heading: 'Authentication cookies', body: 'We use httpOnly cookies for session management so your login token is not exposed to browser scripts.' },
      { heading: 'Content you share', body: 'Posts, comments, and communities you create are visible to other users according to app features.' },
      { heading: 'Security logs', body: 'Basic security events (such as sign-ins and password changes) are recorded to help you monitor account activity.' },
    ],
  },
  terms: {
    title: 'User Agreement',
    intro: 'Terms for using this course project Reddit Clone application.',
    sections: [
      { heading: 'Account responsibility', body: 'You are responsible for keeping your login credentials secure and for activity under your account.' },
      { heading: 'Acceptable use', body: 'Do not attempt to exploit vulnerabilities, bypass authentication, or abuse rate limits.' },
      { heading: 'Moderation', body: 'Community moderators may remove posts or comments and ban members who violate community rules.' },
      { heading: 'Educational project', body: 'This application is built as a Web Development course project and provided as-is for demonstration.' },
    ],
  },
  accessibility: {
    title: 'Accessibility',
    intro: 'Our commitment to making this app usable for everyone.',
    sections: [
      { heading: 'Keyboard navigation', body: 'Interactive controls, dialogs, and feed shortcuts support keyboard navigation.' },
      { heading: 'Theme & readability', body: 'Switch between dark and light themes from the user menu. Titles and text automatically adapt to RTL/LTR languages.' },
      { heading: 'Clear labels', body: 'Buttons and form fields include descriptive labels and clear validation feedback.' },
      { heading: 'Image fallbacks', body: 'Missing avatars fall back automatically to letter badges so layouts stay readable.' },
    ],
  },
};

export default function InfoPage() {
  const { topic } = useParams();
  const page = PAGES[topic] ?? PAGES.rules;

  return (
    <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
      <Link to="/" className="mb-4 inline-flex items-center gap-2 text-xs font-medium text-muted hover:text-ink">
        <ArrowLeft size={16} /> Back to Home
      </Link>
      <h1 className="text-2xl font-bold">{page.title}</h1>
      <p className="mt-2 text-sm text-muted">{page.intro}</p>

      <div className="mt-6 space-y-5">
        {page.sections.map((section) => (
          <section key={section.heading} className="border-t border-line pt-4">
            <h2 className="text-base font-semibold">{section.heading}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{section.body}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
