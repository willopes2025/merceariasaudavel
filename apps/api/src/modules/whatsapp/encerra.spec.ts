import { describe, expect, it } from 'vitest';
import { soEncerra } from './whatsapp-agent.service';

describe('soEncerra', () => {
  it.each(['sim', 'Ok, obrigada!', '👍', 'Valeu, boa tarde', 'Muito obrigado viu', 'Tá bom', 'obg 🙏', 'Isso mesmo', 'kkkk', 'Amém', 'Combinado, até mais', 'Ok. Obg'])('encerra: %s', (t) => expect(soEncerra(t)).toBe(true));
  it.each(['sim, quero 2 unidades', 'qual o preço do whey?', 'ok mas e a entrega?', 'pode ser amanhã?', 'Bom dia, vocês têm pasta de amendoim?', 'obrigada, e o horário de sábado?'])('pede algo: %s', (t) => expect(soEncerra(t)).toBe(false));
});
