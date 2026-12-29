# Monteur vidéo

Monteur vidéo gratuit qui tourne entièrement dans le navigateur. Les vidéos restent sur l'appareil : rien n'est envoyé.

- Coupe des blancs, scission, vitesse
- Transcription automatique du français, faite sur l'appareil (175 Mo téléchargés la première fois)
- Sous-titres animés, calés sur la voix, ou à partir d'un script ou d'un fichier SRT
- Zooms, couleurs, transitions, textes, plans de coupe, écran partagé, chrono
- Musique qui baisse sous la voix, réduction du bruit, volume à −14 LUFS
- Export MP4 en 9:16, 4:5, 1:1 ou 16:9
- Onglet **Quêtes** : 36 scripts et leurs plans de tournage, montés automatiquement

## Utiliser

Ouvrir la page dans un navigateur récent (WebCodecs et WebGL2 nécessaires). `#quete-12` à la fin de l'adresse ouvre directement la quête 12.

Garder l'écran allumé pendant un export. Les montages en cours sont gardés dans le navigateur : effacer ses données les supprime.

## Modifier

Aucune compilation. Pour lancer la page sur un ordinateur : `python3 -m http.server`, puis `http://localhost:8000`.

| Fichier | Rôle |
|---|---|
| `quetes.json` | scripts, textes à l'écran, plans et légendes |
| `js/quetes.js` | calage du plan de tournage sur la voix |
| `js/core.js` | montage : coupes, temps, annulation |
| `js/render.js` | images : effets, sous-titres, textes |
| `js/audio.js` | son : bruit, musique, volume |
| `js/export.js` | création du MP4 |
| `js/asr-worker.js`, `voix/` | transcription |

Composants tiers : voir [LICENCES.md](LICENCES.md).
