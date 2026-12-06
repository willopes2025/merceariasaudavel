import { afterEach, describe, expect, it } from 'vitest';
import { cfg, cfgSource, decryptSecret, encryptSecret, onIntegrationsChange, secretHint, setIntegrationValues } from './integrations';

describe('integrações', () => {
  afterEach(() => {
    setIntegrationValues(new Map());
    delete process.env.TESTE_CHAVE;
  });

  it('criptografa e abre de volta, com resultado diferente a cada vez', () => {
    process.env.JWT_SECRET ??= 'segredo-de-teste';
    const a = encryptSecret('sk-ant-123');
    const b = encryptSecret('sk-ant-123');
    expect(a).not.toBe(b);
    expect(a).not.toContain('sk-ant');
    expect(decryptSecret(a)).toBe('sk-ant-123');
    const adulterado = a.slice(0, -2) + (a.endsWith('A') ? 'B' : 'A');
    expect(() => decryptSecret(adulterado)).toThrow();
  });

  it('vale o que foi gravado na tela; vazio na tela, vale o .env', () => {
    process.env.TESTE_CHAVE = 'do-env';
    expect(cfg('TESTE_CHAVE')).toBe('do-env');
    expect(cfgSource('TESTE_CHAVE')).toBe('env');
    let avisos = 0;
    onIntegrationsChange(() => avisos++);
    setIntegrationValues(new Map([['TESTE_CHAVE', 'da-tela']]));
    expect(cfg('TESTE_CHAVE')).toBe('da-tela');
    expect(cfgSource('TESTE_CHAVE')).toBe('tela');
    expect(avisos).toBe(1);
    setIntegrationValues(new Map());
    expect(cfg('TESTE_CHAVE')).toBe('do-env');
  });

  it('mostra só o final da chave', () => {
    expect(secretHint('sk-ant-abcdef1234')).toBe('••••1234');
    expect(secretHint('curta')).toBe('••••');
  });
});
