// SPDX-License-Identifier: MPL-2.0
//
//  guessideas.ts: words to try when a player has no guess left.
//
//  Each opens a different topic, so its heat says something new. None can be a
//  daily or practice answer (tests/dive.test.ts checks), and the list is the
//  same whatever the secret is, so it gives nothing away.
//

import type { PlayLang } from "./playlang.ts";

export const GUESS_IDEAS: Record<PlayLang, string[]> = {
  en: "animal food building weather vehicle clothing machine furniture plant tool sport body metal emotion job drink color war sound game medicine".split(" "),
  es: "animal comida edificio clima vehículo ropa máquina mueble planta herramienta deporte cuerpo metal emoción trabajo vidrio bebida color sonido juego medicina tierra".split(" "),
  fr: "animal nourriture bâtiment météo véhicule vêtement machine meuble plante outil sport corps métal émotion travail boisson couleur son jeu médecine terre".split(" "),
  it: "animale cibo edificio clima veicolo mobile pianta attrezzo sport corpo metallo emozione lavoro vetro bevanda colore suono gioco medicina terra".split(" "),
  de: "tier essen gebäude wetter fahrzeug kleidung maschine möbel pflanze werkzeug sport körper metall gefühl arbeit getränk farbe geräusch spiel medizin erde".split(" "),
  zh: "动物 食物 建筑 天气 车辆 衣服 机器 家具 植物 工具 运动 身体 金属 情感 工作 玻璃 饮料 颜色 声音 游戏 医学 土地".split(" "),
};
