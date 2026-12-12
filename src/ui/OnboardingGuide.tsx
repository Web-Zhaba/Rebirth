import { pickTool } from "../map/toolPick";
import { tool } from "../map/tools";
import { speed, state } from "../simClient";
import { L } from "../i18n";
import { Icon } from "./Icon";
import { Button } from "./kit";
import {
  evaluateOnboarding,
  ONBOARDING_DONE,
  ONBOARDING_FOUNDING,
  shouldShowFoundingOnboarding,
  shouldShowTownOnboarding,
} from "./onboardingModel";
import {
  completeOnboarding,
  onboardingCollapsed,
  onboardingReopened,
  onboardingSawIncomplete,
  onboardingStatus,
  skipOnboarding,
  toggleOnboardingCollapsed,
} from "./onboardingStore";
import { openPanel, rightPanel } from "./panels";
import { isWelcomeOpen } from "./welcomeStore";
import { SEMANTIC_IDS } from "./semanticIds";
import { LANDMARK_LABELS } from "./semanticModel";
import "./onboarding.css";

// Pre-founding guide: non-modal torn-bark slip that yields immediately once a spot is clicked or skipped.
export function FoundingOnboarding({ hasPoint }: { hasPoint: boolean }) {
  if (isWelcomeOpen.value || !shouldShowFoundingOnboarding(onboardingStatus.value, hasPoint)) return null;
  return (
    <section class="onboarding-found" aria-labelledby={SEMANTIC_IDS.onboardingTitle}>
      <div class="onboarding-found-sheet">
        <div class="onboarding-found-head">
          <span class="guide-bead" aria-hidden="true" />
          <h2 id={SEMANTIC_IDS.onboardingTitle}>{ONBOARDING_FOUNDING.title}</h2>
        </div>
        <p class="onboarding-found-body">{ONBOARDING_FOUNDING.body}</p>
        <div class="onboarding-found-foot">
          <Button variant="ghost" class="onboarding-found-skip" onClick={skipOnboarding}>
            {ONBOARDING_FOUNDING.skipLabel}
          </Button>
        </div>
      </div>
    </section>
  );
}

// In-town guide: collapsible tar+bark card in .side-col tracking five non-linear early milestones.
export function OnboardingGuide() {
  const s = state.value;
  if (!s) return null;

  const status = onboardingStatus.value;
  const collapsed = onboardingCollapsed.value;
  const sawIncomplete = onboardingSawIncomplete.value;
  const reopened = onboardingReopened.value;
  const progress = evaluateOnboarding(s, speed.value);

  if (!shouldShowTownOnboarding(status, progress.allDone, sawIncomplete, reopened)) return null;

  const step = progress.activeStep;
  const action = step?.action;
  const isToolLive = action?.kind === "tool" && tool.value === action.tool;
  const isPanelLive = action?.kind === "panel" && rightPanel.value === action.panel;
  const isLive = isToolLive || isPanelLive;

  const runAction = () => {
    if (!action) return;
    if (action.kind === "tool") pickTool(action.tool);
    else openPanel(action.panel);
  };

  return (
    <section class={collapsed ? "guide is-collapsed" : "guide"} aria-label={LANDMARK_LABELS.onboarding}>
      <div class="guide-bar">
        <button
          type="button"
          class="guide-head"
          aria-expanded={!collapsed}
          aria-controls={!collapsed ? SEMANTIC_IDS.onboardingBody : undefined}
          onClick={toggleOnboardingCollapsed}
        >
          {progress.allDone ? (
            <Icon name="check" size={14} class="guide-done-ic" />
          ) : (
            <span class="guide-bead" aria-hidden="true" />
          )}
          <span>{L("Первые шаги", "First steps")}</span>
          <span class="guide-count">
            {progress.doneCount} / {progress.total}
          </span>
          <Icon name={collapsed ? "caretDown" : "caretUp"} size={12} />
        </button>
        <button
          type="button"
          class="guide-close"
          aria-label={L("Пропустить обучение", "Skip guide")}
          title={L("Пропустить обучение", "Skip guide")}
          onClick={skipOnboarding}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      {!collapsed && (
        <div class="guide-body" id={SEMANTIC_IDS.onboardingBody}>
          <div class="guide-track" aria-hidden="true">
            {progress.steps.map((item) => {
              const cls = item.done
                ? "guide-seg is-done"
                : step && item.id === step.id
                  ? "guide-seg is-current"
                  : "guide-seg";
              return <span key={item.id} class={cls} />;
            })}
          </div>
          {progress.allDone ? (
            <>
              <h3 class="guide-title" id={SEMANTIC_IDS.onboardingTitle}>
                {ONBOARDING_DONE.title}
              </h3>
              <ul class="guide-done-list">
                {progress.steps.map((item) => (
                  <li key={item.id}>
                    <Icon name="check" size={13} />
                    <span>{item.shortTitle}</span>
                  </li>
                ))}
              </ul>
              <p class="guide-text">{ONBOARDING_DONE.body}</p>
              <div class="guide-actions">
                <Button variant="primary" class="guide-cta" onClick={completeOnboarding}>
                  {ONBOARDING_DONE.doneLabel}
                </Button>
              </div>
            </>
          ) : (
            step &&
            action && (
              <>
                <h3 class="guide-title" id={SEMANTIC_IDS.onboardingTitle}>
                  {step.title}
                </h3>
                <p class="guide-text">{step.body}</p>
                {step.note && (
                  <p class={step.note.tone === "warn" ? "guide-note is-warn" : "guide-note"}>{step.note.text}</p>
                )}
                <div class="guide-actions">
                  <Button
                    variant="primary"
                    class={isLive ? "guide-cta is-live" : "guide-cta"}
                    aria-pressed={isLive}
                    onClick={runAction}
                  >
                    <Icon name={isToolLive ? "check" : action.icon} size={14} />
                    {isToolLive ? L("Инструмент выбран", "Tool active") : action.label}
                  </Button>
                  <button type="button" class="link guide-skip" onClick={skipOnboarding}>
                    {L("Пропустить обучение", "Skip guide")}
                  </button>
                </div>
              </>
            )
          )}
        </div>
      )}
    </section>
  );
}
