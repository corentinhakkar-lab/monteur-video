# Composants tiers

| Composant | Fichiers | Licence |
|---|---|---|
| [Mediabunny 1.66.8](https://github.com/Vanilagy/mediabunny) | `lib/mediabunny.min.mjs` | [MPL-2.0](lib/licences/mediabunny-MPL-2.0.txt) |
| [@mediabunny/aac-encoder 1.66.8](https://github.com/Vanilagy/mediabunny) | `lib/mediabunny-aac-encoder.*` | MPL-2.0 ; contient du code [FFmpeg](https://ffmpeg.org) sous [LGPL-2.1](lib/licences/ffmpeg-LGPL-2.1.txt) ([détails](lib/licences/ffmpeg-LICENSE.md)) |
| [ONNX Runtime Web 1.31.1](https://github.com/microsoft/onnxruntime) | `voix/ort*` | [MIT](lib/licences/onnxruntime-MIT.txt) |
| Modèle vocal français [NVIDIA stt_fr_fastconformer_hybrid_large_pc](https://huggingface.co/nvidia/stt_fr_fastconformer_hybrid_large_pc) | `voix/modele-*.bin`, `voix/tokens.txt` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Voix de l'exemple, modèle Piper « siwis » entraîné sur [SIWIS French Speech Synthesis Database](https://datashare.is.ed.ac.uk/handle/10283/2353) | `demo/exemple.mp4` | CC BY 4.0 |

Les fichiers de Mediabunny sont ceux du paquet npm, sans modification. Les polices sont chargées depuis Google Fonts et ne sont pas incluses.

Le modèle vocal est la conversion ONNX int8 de sa branche CTC, faite par [ryusei.io](https://huggingface.co/ryusei-46/fastconformer-ctc-eu-ONNX) et redistribuée par [BackBox Labs](https://huggingface.co/backbox-labs/fastconformer-ctc-int8-onnx) (`fr/model.int8.onnx`). Seul changement ici : le fichier est découpé en morceaux de 24 Mo. SHA-256 une fois recollé : `39472c0b07c0c9022517e23d34b0a73b32476cd58660c8d063bd7307a9bbb7fb`. NVIDIA, ryusei.io et BackBox Labs ne cautionnent pas ce projet.
