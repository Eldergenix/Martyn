<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · **Français** · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Échangez avec différents modèles d’IA, reliez vos notes et rédigez vos rapports dans une seule application de bureau.**

Gardez une discussion ouverte à côté d’un PDF ou d’un tableau. Vérifiez une source, enregistrez le passage qui vous intéresse et transformez vos notes en rapport Markdown sans perdre le fil.

[Voir la démo de 53 secondes](https://martyn-ai.com/) · [Télécharger la vidéo](../assets/martyn/martyn-tour.mp4?raw=true) · [Versions sur GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Une discussion du projet à côté d’un tableau CSV et d’une liste de tâches](../assets/martyn/tour-panels.png)

## Télécharger Martyn

| Ordinateur | Téléchargement |
| --- | --- |
| Mac avec puce Apple (série M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac avec processeur Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Programme d’installation](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Sur Mac, ouvrez l’image disque et faites glisser Martyn dans le dossier Applications. Sous Windows, lancez le programme d’installation. Sous Linux, installez le paquet Debian ou rendez le fichier AppImage exécutable, puis ouvrez-le.

**Avant l’installation**

Les deux versions de Martyn 0.18.5 pour Mac sont signées avec un certificat Developer ID et notariées par Apple. Le programme d’installation Windows n’est pas signé et peut déclencher un avertissement. [Vérifiez les sommes de contrôle SHA-256](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Votre premier projet

1. Martyn utilise la langue de votre système. Pour en choisir une autre, ouvrez **Paramètres → Langue**. Certains panneaux sont encore en anglais.
2. Ouvrez **Paramètres → Fournisseurs**. Si vous avez déjà ouvert une session dans la CLI de Claude Code ou d’OpenAI Codex, reliez-la à Martyn. Vous pouvez aussi utiliser votre propre clé API. Martyn prend en charge OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM et les endpoints compatibles avec OpenAI. Les modèles disponibles et les tarifs dépendent de votre compte.
3. Sélectionnez **Nouveau projet** et donnez-lui un nom. Dans **Coffre de connaissances**, importez des fichiers Markdown, un coffre Obsidian ou un dépôt GitHub public. Suivez les liens entre les notes dans le graphe.
4. Ouvrez **Nouvelle discussion**, choisissez un modèle et tapez `@` pour insérer un extrait. Essayez de demander « Quelles observations étayent cette conclusion ? Cite les lignes pertinentes et signale les données manquantes. »

## Recherche et rédaction

- **Recherche bibliographique** — Trouvez des articles scientifiques sur Crossref et OpenAlex. Vérifiez les sources avant d’ajouter des extraits à un brouillon.
- **Comparaison de modèles** — Utilisez la fonction Conseil (LLM Council) pour comparer les réponses et en examiner la synthèse. Chaque requête envoyée à un modèle peut être facturée séparément.
- **Documents** — Lisez des fichiers PDF et DOCX, filtrez des tableaux CSV et TSV et gardez vos tâches à côté de la discussion. Scindez le panneau ou déplacez un onglet dans une fenêtre distincte.
- **Rapports** — Modifiez un brouillon en Markdown, enregistrez des versions et exportez une copie. Faites une recherche dans l’historique des discussions ou restaurez une discussion archivée.
- **Extensions** — Tapez `/` pour afficher les commandes. Ajoutez des compétences en Markdown, des plugins d’aide à la rédaction et des ressources textuelles issues de connecteurs MCP.

![Une note de synthèse en Markdown et ses versions enregistrées à côté de la discussion](../assets/martyn/tour-brief.png)

## Raccourcis clavier

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Nouvelle discussion | `⌘ N` | `Ctrl N` |
| Rechercher dans l'historique | `⌘ K` | `Ctrl K` |
| Paramètres | `⌘ ,` | `Ctrl ,` |
| Arrêter la réponse | `Esc` | `Esc` |

## Confidentialité et disponibilité

Vos notes, discussions et rapports sont enregistrés localement dans votre profil. Vous pouvez travailler sur vos notes et vos rapports sans compte auprès d’un fournisseur de modèles. Aucune clé API n’est fournie. Un modèle distant peut recevoir des messages récents, la mémoire du projet, des pièces jointes et les extraits sélectionnés. Les catalogues, les recherches bibliographiques et les connecteurs distants utilisent également le réseau.

Dans les paramètres, vous pouvez autoriser le calcul de statistiques dans un bac à sable.

Chaque téléchargement inclut les pentests ARTEX, les outils de recherche et de reconnaissance de NotHoly, les fournisseurs Hinoki, Abliteration et Lysios, OBLITERATUS en un clic, les sandboxes cloud et le contrôle du bureau. Chaque sandbox, session de bureau, scan de ports, envoi de fichier et installation d’ARTEX demande d’abord votre accord. Ne testez que des systèmes qui vous appartiennent ou que vous êtes autorisé à tester.

[Guide original en anglais](../../README.md) · [Signaler un problème de sécurité](../../SECURITY.md) · [Mentions légales du projet](../../NOTICE.md)
