import type { EventSummary } from "./types";

const themes = [
  { image: "event-cyber.jpg", matches: /\b(?:cyber(?:[\s-]*security)?|infosec|information security)\b|סייבר|אבטחת\s+מידע/iu },
  { image: "event-ai.jpg", matches: /\b(?:ai|artificial intelligence|machine learning|llms?)\b|בינה\s+מלאכותית|למידת\s+מכונה/iu },
  { image: "venue.jpg", matches: /\b(?:workshops?|training|seminars?|masterclass(?:es)?)\b|סדנ[הא]|סדנאות|הכשרה|השתלמות/iu },
  { image: "team.jpg", matches: /\b(?:networking|meetups?|team building)\b|נטוורקינג|גיבוש/iu },
];

const generalCovers = ["summit-stage.jpg", "venue.jpg", "operations.jpg"];

export function eventCover(event: Pick<EventSummary, "id" | "name" | "description">) {
  // A topic in the title takes precedence over incidental mentions in the description.
  const theme = themes.find(item => item.matches.test(event.name)) ??
    themes.find(item => item.matches.test(event.description));
  const coverIndex = [...event.id].reduce((index, character) =>
    (index * 31 + character.charCodeAt(0)) % generalCovers.length, 0);
  return `/imagery/${theme?.image ?? generalCovers[coverIndex]}`;
}
