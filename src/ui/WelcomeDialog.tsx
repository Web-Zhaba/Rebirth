import "./welcome.css";
import goalImg from "./assets/welcome-goal.webp";
import growthImg from "./assets/welcome-growth.webp";
import heritageImg from "./assets/welcome-heritage.webp";
import worldImg from "./assets/welcome-world.webp";
import {resourcePort} from "./resourcePort";
import { city } from "../simClient";
import { Button, Dialog } from "./kit";
import { Icon } from "./Icon";
import { WELCOME_CARDS, welcomeCopy, type WelcomeCard } from "./welcomeModel";
import { closeWelcome, isWelcomeOpen } from "./welcomeStore";

const CARD_IMAGE: Record<WelcomeCard["id"], string> = {
  goal: goalImg,
  world: worldImg,
  heritage: heritageImg,
  growth: growthImg,
};

export function WelcomeDialog() {
  if (!isWelcomeOpen.value) return null;
  const copy = welcomeCopy(city.value !== null,!!resourcePort.value);
  return (
    <Dialog title={copy.title} class="welcome-dialog" onClose={closeWelcome}>
      <p class="welcome-lead">{copy.lead}</p>
      <div class="welcome-grid">
        {WELCOME_CARDS.map((card) => (
          <article key={card.id} class="welcome-card">
            <div class="welcome-card-media">
              <img src={CARD_IMAGE[card.id]} alt={card.imageAlt} width={640} height={360} decoding="async" />
            </div>
            <div class="welcome-card-content">
              <div class="welcome-card-head">
                <Icon name={card.icon} size={16} class="welcome-card-ic" />
                <h3>{card.title}</h3>
              </div>
              <p class="welcome-card-body">{card.body}</p>
            </div>
          </article>
        ))}
      </div>
      <div class="welcome-foot">
        <span class="welcome-note">{copy.footNote}</span>
        <Button variant="primary" class="welcome-cta" onClick={closeWelcome}>
          {copy.actionLabel}
        </Button>
      </div>
    </Dialog>
  );
}
