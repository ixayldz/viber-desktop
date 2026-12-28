import type { PlanStep } from '@viber-desktop/contracts';
import { Check, Circle, CircleDot } from 'lucide-react';

export function PlanSteps({ steps }: { steps: PlanStep[] }) {
  return (
    <ul className="plan-steps">
      {steps.map((step) => (
        <li key={`${step.status}-${step.text}`} data-status={step.status}>
          {step.status === 'done' ? (
            <Check />
          ) : step.status === 'in_progress' ? (
            <CircleDot />
          ) : (
            <Circle />
          )}
          <span>{step.text}</span>
        </li>
      ))}
    </ul>
  );
}
