import { randomInt } from 'node:crypto';

/** Sem letras e números que se confundem (0/O, 1/l/I), fácil de ditar ou digitar no celular. */
const LETRAS = 'abcdefghjkmnpqrstuvwxyz';
const NUMEROS = '23456789';

/** Senha provisória: três blocos de 4, ex. "kfpr-7m2q-xh4t" (14 caracteres, ~60 bits). */
export function gerarSenhaProvisoria(): string {
  const todos = LETRAS + NUMEROS;
  const bloco = () => Array.from({ length: 4 }, () => todos[randomInt(todos.length)]).join('');
  let s = '';
  do s = [bloco(), bloco(), bloco()].join('-');
  while (!/\d/.test(s) || !/[a-z]/.test(s));
  return s;
}
