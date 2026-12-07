import React, { useState } from 'react';
import {
  HelpCircle,
  Search,
  BookOpen,
  LifeBuoy,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from 'lucide-react';
import './HelpPage.css';

interface FAQItem {
  question: string;
  answer: string;
  category: string;
}

const FAQ_DATA: FAQItem[] = [
  {
    category: 'Reporting Waste',
    question: 'How do I report a waste incident or illegal dumping?',
    answer:
      'Sign in as a citizen and open Report Waste. Choose a category, describe the issue, enter a human-readable location, select a priority, and optionally attach a JPEG, PNG, or WebP photo up to 5 MB. Submit the form to create your report.',
  },
  {
    category: 'Pickups',
    question: 'How do I request a pickup for recyclable materials?',
    answer:
      'Open one of your eligible reports and choose Request Pickup. The request is created for that report; an administrator schedules it and may assign an active collector. Track its status, schedule, and collector under My Pickups. A collector is not automatically assigned when you submit the request.',
  },
  {
    category: 'Collector Accounts',
    question: 'Who manages collector access and pickup assignments?',
    answer:
      'Administrators manage collector account activation and pickup assignments. Only active collector accounts can use collector operations.',
  },
  {
    category: 'Notifications & Audit',
    question: 'Where can I track updates on my submitted reports?',
    answer:
      'Report and pickup updates appear in Notifications and in the recorded events available in Activity Log. The notification badge refreshes periodically (about every 30 seconds), and opening the notification menu fetches recent items. This is not a push-based real-time feed.',
  },
];

export const HelpPage: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [openQuestion, setOpenQuestion] = useState<string | null>(FAQ_DATA[0]?.question ?? null);
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();

  const filteredFAQs = FAQ_DATA.filter(
    faq =>
      faq.question.toLowerCase().includes(normalizedSearchQuery) ||
      faq.answer.toLowerCase().includes(normalizedSearchQuery) ||
      faq.category.toLowerCase().includes(normalizedSearchQuery),
  );

  return (
    <div className="help-page-container">
      {/* Header */}
      <div className="help-hero">
        <div className="help-hero-icon">
          <HelpCircle size={32} />
        </div>
        <h1 className="help-hero-title">Knowledge & Help Center</h1>
        <p className="help-hero-subtitle">
          Find answers about waste reports, pickups, and platform features.
        </p>

        {/* Search */}
        <div className="help-search-bar">
          <Search size={18} className="help-search-icon" />
          <input
            className="help-search-input"
            placeholder="Search help topics, FAQs, and waste categories..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            type="search"
            aria-label="Search help topics"
          />
        </div>
      </div>

      <div className="help-layout">
        {/* FAQs List */}
        <section className="help-faq-section" aria-labelledby="help-faq-heading">
          <div className="section-header">
            <BookOpen size={20} className="section-icon" />
            <h2 id="help-faq-heading" className="section-heading">Frequently Asked Questions</h2>
          </div>

          <div className="faq-accordion">
            {filteredFAQs.length === 0 ? (
              <div className="faq-empty">
                No matching help articles found for "{searchQuery.trim()}".
              </div>
            ) : (
              filteredFAQs.map(faq => {
                const faqId = FAQ_DATA.indexOf(faq);
                const isOpen = openQuestion === faq.question;
                return (
                  <div key={faq.question} className={`faq-card ${isOpen ? 'open' : ''}`}>
                    <button
                      id={`faq-question-${faqId}`}
                      className="faq-question-btn"
                      onClick={() => setOpenQuestion(isOpen ? null : faq.question)}
                      aria-expanded={isOpen}
                      aria-controls={`faq-answer-${faqId}`}
                    >
                      <span className="faq-category-tag">{faq.category}</span>
                      <span className="faq-question-text">{faq.question}</span>
                      {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </button>
                    <div
                      id={`faq-answer-${faqId}`}
                      className="faq-answer"
                      role="region"
                      aria-labelledby={`faq-question-${faqId}`}
                      hidden={!isOpen}
                    >
                      {faq.answer}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Contact Support Card */}
        <aside className="help-contact-section" aria-labelledby="support-heading">
          <div className="contact-card">
            <div className="contact-header">
              <LifeBuoy size={22} className="contact-icon" />
              <div>
                <h3 id="support-heading">Support requests</h3>
                <p>Help articles are available; support tickets are not.</p>
              </div>
            </div>

            <div className="support-unavailable" role="note">
              <strong>Support ticket submission is not available.</strong>
              <p>
                This version has no support-ticket service connected to this page. Requests cannot be
                sent, saved, or tracked here. Please do not enter sensitive information.
              </p>
            </div>

            <div className="contact-footer">
              <ShieldCheck size={16} />
              <span>GreenLoop Help Center</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
