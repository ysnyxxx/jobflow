import type { EmailInput } from '@/types/job';

const DAY = 24 * 60 * 60 * 1000;

export interface MockEmail extends EmailInput {
  id: string;
}

/** A calendar date in the user's time zone, e.g. "December 25, 2026". */
function longDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

/**
 * Demo inbox for "Simulate email sync". Four emails match the sample jobs in mockData.ts and
 * one is from a company that is not tracked yet, so it lands in Pending review.
 */
export function createMockEmails(now: number = Date.now()): MockEmail[] {
  return [
    {
      id: 'mock-harbour-received',
      from: 'Harbour Logistics Careers <careers@harbourlogistics.example>',
      subject: 'Application received: Full-Stack Developer (Graduate)',
      body: [
        'Hi there,',
        '',
        'Thank you for applying to Harbour Logistics. We have received your application for the Full-Stack Developer (Graduate) position (Job ID: HL-FS-031).',
        'Our team will review your profile and get back to you if your experience matches what we are looking for.',
        '',
        'Best regards,',
        'Harbour Logistics Talent Team',
      ].join('\n'),
    },
    {
      id: 'mock-cobalt-assessment',
      from: 'Cobalt Health Recruiting <talent@cobalthealth.example>',
      subject: 'Next step: Online assessment for QA Automation Engineer',
      body: [
        'Hello,',
        '',
        'Thanks for your interest in the QA Automation Engineer role at Cobalt Health (Req ID: CH-QAA-09).',
        'As the next step, we would like you to complete a 90-minute HackerRank coding assessment.',
        `Please complete it by ${longDate(now + 5 * DAY)}.`,
        '',
        'Good luck!',
        'Cobalt Health Recruiting',
      ].join('\n'),
    },
    {
      id: 'mock-pixelforge-interview',
      from: 'Pixelforge Studios <jobs@pixelforge.example>',
      subject: 'Interview invitation – Unity Developer',
      body: [
        'Hi,',
        '',
        'Thanks for the Unity prototype you sent over, the team enjoyed reviewing it.',
        'We would like to invite you to a 45-minute technical interview with our gameplay lead for the Unity Developer position.',
        `Please reply with your availability by ${longDate(now + 3 * DAY)}.`,
        '',
        'Cheers,',
        'Pixelforge Studios',
      ].join('\n'),
    },
    {
      id: 'mock-brightpath-rejection',
      from: 'Brightpath Fintech Talent Acquisition <no-reply@brightpath.example>',
      subject: 'Update on your application – Software Test Engineer',
      body: [
        'Dear candidate,',
        '',
        'Thank you for your interest in the Software Test Engineer role at Brightpath Fintech.',
        'After careful consideration, we regret to inform you that we will not be moving forward with your application at this time.',
        '',
        'We wish you all the best in your job search.',
        'Brightpath Fintech',
      ].join('\n'),
    },
    {
      id: 'mock-vertex-received',
      from: 'Vertex Robotics Hiring Team <hiring@vertexrobotics.example>',
      subject: 'Your application for Junior Robotics Software Engineer',
      body: [
        'Hello,',
        '',
        'Thanks for applying! We have received your application for the Junior Robotics Software Engineer position at Vertex Robotics.',
        'We review every application carefully and will be in touch soon.',
        '',
        'Vertex Robotics',
      ].join('\n'),
    },
  ];
}
