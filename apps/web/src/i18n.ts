/**
 * Minimal i18n (French first). Kept dependency-free to save bytes on low-end phones;
 * swap for i18next/ICU if pluralisation needs outgrow `{var}` interpolation (docs/adr/0008-frontend.md).
 */
import { useSyncExternalStore } from "react";

const fr = {
  "app.name": "EXETAT",
  "app.tagline": "Préparation à l'Examen d'État",
  "login.student": "Élève",
  "login.staff": "Enseignant / personnel",
  "login.classCode": "Code de la classe",
  "login.username": "Nom d'utilisateur",
  "login.pin": "Code PIN",
  "login.email": "Adresse e-mail",
  "login.password": "Mot de passe",
  "login.submit": "Se connecter",
  "login.error": "Identifiants incorrects.",
  "login.rateLimited": "Trop de tentatives. Réessayez dans quelques minutes.",
  "nav.logout": "Se déconnecter",
  "home.hello": "Bonjour {name}",
  "home.chooseSubject": "Choisissez une matière",
  "home.chooseTopic": "Choisissez un chapitre",
  "home.practiseAll": "Toute la matière",
  "home.noContent": "Aucun programme disponible pour le moment.",
  "home.staffNote": "L'espace auteur et enseignant arrive dans une prochaine version. Vous pouvez tout de même vous entraîner.",
  "practice.loading": "Chargement…",
  "practice.check": "Valider",
  "practice.next": "Question suivante",
  "practice.correct": "Bonne réponse !",
  "practice.partial": "Réponse partiellement correcte ({pct} %)",
  "practice.incorrect": "Réponse incorrecte",
  "practice.explanation": "Explication",
  "practice.correctAnswer": "Bonne réponse : {answer}",
  "practice.review": "Revoir cette notion",
  "practice.done": "Bravo, vous avez terminé toutes les questions de ce chapitre !",
  "practice.back": "Retour",
  "practice.score": "Score : {score} / {total}",
  "practice.true": "Vrai",
  "practice.false": "Faux",
  "practice.value": "Votre réponse",
  "practice.unit": "Unité",
  "practice.answer": "Votre réponse",
  "practice.unsupported": "Ce type de question n'est pas encore disponible sur cet appareil.",
  "practice.report": "Signaler un problème",
  "practice.reported": "Merci, le problème a été signalé.",
  "practice.offline": "Vous êtes hors ligne. Votre réponse sera envoyée dès le retour du réseau.",
  "error.generic": "Une erreur est survenue. Réessayez.",
  "error.network": "Pas de connexion internet.",
  "lang.switch": "English",
  "report.myClasses": "Mes classes",
  "report.students": "{n} élèves",
  "report.code": "code",
  "report.asOf": "données au {date}",
  "report.active": "élèves actifs (7 jours)",
  "report.answers": "réponses (7 jours)",
  "report.lastMock": "dernier examen blanc",
  "report.offline": "réponses hors ligne",
  "report.weakest": "Notions à retravailler",
  "report.weakestHelp": "Part des élèves qui maîtrisent chaque notion (au moins 60 % de réussite sur leurs 10 dernières réponses).",
  "report.needHelp": "Élèves à accompagner",
  "report.nobody": "Aucun élève sous 50 % de réussite.",
  "report.nAnswers": "{n} réponses",
  "report.allObjectives": "Notions les mieux maîtrisées",
  "report.showAll": "Voir les {n} notions",
  "report.showLess": "Réduire",
  "demo.banner": "Données de démonstration : programme, écoles, élèves et questions sont fictifs.",
  "demo.accounts": "Comptes de démonstration",
  "demo.accountsHelp": "Entrez en un clic, ou tapez-les ci-dessus (mot de passe enseignant : {pw} · PIN élève : {pin}). Rien n'est enregistré.",
  "demo.enter": "Entrer",
} as const;
export type Key = keyof typeof fr;

const en: Record<Key, string> = {
  "app.name": "EXETAT",
  "app.tagline": "State Exam preparation",
  "login.student": "Student",
  "login.staff": "Teacher / staff",
  "login.classCode": "Class code",
  "login.username": "Username",
  "login.pin": "PIN",
  "login.email": "Email",
  "login.password": "Password",
  "login.submit": "Sign in",
  "login.error": "Incorrect credentials.",
  "login.rateLimited": "Too many attempts. Try again in a few minutes.",
  "nav.logout": "Sign out",
  "home.hello": "Hello {name}",
  "home.chooseSubject": "Choose a subject",
  "home.chooseTopic": "Choose a chapter",
  "home.practiseAll": "Whole subject",
  "home.noContent": "No curriculum available yet.",
  "home.staffNote": "The authoring and teacher area arrives in a later version. You can still practise.",
  "practice.loading": "Loading…",
  "practice.check": "Check",
  "practice.next": "Next question",
  "practice.correct": "Correct!",
  "practice.partial": "Partly correct ({pct}%)",
  "practice.incorrect": "Incorrect",
  "practice.explanation": "Explanation",
  "practice.correctAnswer": "Correct answer: {answer}",
  "practice.review": "Review this topic",
  "practice.done": "Well done, you've finished every question in this chapter!",
  "practice.back": "Back",
  "practice.score": "Score: {score} / {total}",
  "practice.true": "True",
  "practice.false": "False",
  "practice.value": "Your answer",
  "practice.unit": "Unit",
  "practice.answer": "Your answer",
  "practice.unsupported": "This question type isn't available on this device yet.",
  "practice.report": "Report a problem",
  "practice.reported": "Thanks, the problem has been reported.",
  "practice.offline": "You're offline. Your answer will be sent when the network is back.",
  "error.generic": "Something went wrong. Please try again.",
  "error.network": "No internet connection.",
  "lang.switch": "Français",
  "report.myClasses": "My classes",
  "report.students": "{n} students",
  "report.code": "code",
  "report.asOf": "data as of {date}",
  "report.active": "active students (7 days)",
  "report.answers": "answers (7 days)",
  "report.lastMock": "latest mock exam",
  "report.offline": "answers given offline",
  "report.weakest": "Topics to revisit",
  "report.weakestHelp": "Share of students who have mastered each objective (at least 60% correct over their last 10 answers).",
  "report.needHelp": "Students who need help",
  "report.nobody": "No student is below 50% correct.",
  "report.nAnswers": "{n} answers",
  "report.allObjectives": "Best-mastered objectives",
  "report.showAll": "Show all {n} objectives",
  "report.showLess": "Show less",
  "demo.banner": "Demo data: the programme, schools, students and questions are fictional.",
  "demo.accounts": "Demo accounts",
  "demo.accountsHelp": "Sign in with one click, or type them above (teacher password: {pw} · student PIN: {pin}). Nothing is saved.",
  "demo.enter": "Enter",
};

const dicts = { fr, en } as const;
export type Locale = keyof typeof dicts;
const read = (): Locale => { try { return (localStorage.getItem("locale") as Locale) || "fr"; } catch { return "fr"; } };
let locale: Locale = read();
const subs = new Set<() => void>();

export function setLocale(l: Locale) {
  locale = l;
  try { localStorage.setItem("locale", l); } catch { /* private mode */ }
  document.documentElement.lang = l;
  subs.forEach((f) => f());
}
export const getLocale = () => locale;

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  const s: string = dicts[locale][key] ?? fr[key];
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}
/** i18n field from the API, e.g. {"fr": "...", "en": "..."} — falls back to French. */
export const tr = (v: Record<string, string> | null | undefined) => (v ? v[locale] ?? v.fr ?? "" : "");

export function useLocale(): Locale {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => locale);
}
