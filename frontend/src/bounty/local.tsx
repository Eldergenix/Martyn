import { mountNullwright } from "./entry";
if (!window.nullwright) throw new Error("Start Nullwright using npm start.");
mountNullwright(window.nullwright);
