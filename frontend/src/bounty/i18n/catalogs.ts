import type { Catalog } from "./messages/en";
import { en } from "./messages/en";
import ar from "./messages/ar";
import bn from "./messages/bn";
import de from "./messages/de";
import es from "./messages/es";
import fr from "./messages/fr";
import hi from "./messages/hi";
import id from "./messages/id";
import it from "./messages/it";
import ja from "./messages/ja";
import ko from "./messages/ko";
import ptBR from "./messages/pt-BR";
import ru from "./messages/ru";
import tr from "./messages/tr";
import ur from "./messages/ur";
import vi from "./messages/vi";
import zhCN from "./messages/zh-CN";
import zhTW from "./messages/zh-TW";
import type { Locale } from "./locales";

export const catalogs: Record<Locale, Catalog> = {
  en, "zh-CN": zhCN, "zh-TW": zhTW, hi, es, fr, ar, bn, "pt-BR": ptBR,
  ru, ur, id, de, ja, ko, tr, vi, it,
};
