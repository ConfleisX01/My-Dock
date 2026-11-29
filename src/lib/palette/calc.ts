// Calculadora de la paleta. Analizador propio (nunca eval): números, + - * / ^ %, paréntesis.
// Admite "x", "×", "÷" y la coma decimal ("2,5 x 4").

type Token = { type: "num"; value: number } | { type: "op"; value: string };

function tokenize(input: string): Token[] | null {
    const text = input.replace(/[×x]/gi, "*").replace(/÷/g, "/").replace(/,/g, ".").replace(/\s+/g, "");
    const tokens: Token[] = [];
    let i = 0;
    while (i < text.length) {
        const rest = text.slice(i);
        const number = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(rest);
        if (number) {
            tokens.push({ type: "num", value: Number(number[0]) });
            i += number[0].length;
        } else if ("+-*/^%()".includes(text[i])) {
            tokens.push({ type: "op", value: text[i] });
            i++;
        } else return null; // letras u otros símbolos: no es una cuenta
    }
    return tokens;
}

/** Resultado de la cuenta, o null si el texto no es una cuenta (o no tiene ninguna operación). */
export function calculate(input: string): number | null {
    const tokens = tokenize(input.trim().replace(/^=/, ""));
    if (!tokens || tokens.length < 2 || !tokens.some((t) => t.type === "op" && t.value !== "(" && t.value !== ")")) return null;

    let pos = 0;
    const peek = () => tokens[pos];
    const isOp = (v: string) => peek()?.type === "op" && peek().value === v;

    // expr = term (('+'|'-') term)* · term = power (('*'|'/') power)* · power = unary ('^' power)?
    // unary = ('-'|'+') unary | postfix · postfix = primary '%'? · primary = número | '(' expr ')'
    const expr = (): number => {
        let value = term();
        while (isOp("+") || isOp("-")) value = tokens[pos++].value === "+" ? value + term() : value - term();
        return value;
    };
    const term = (): number => {
        let value = power();
        while (isOp("*") || isOp("/")) value = tokens[pos++].value === "*" ? value * power() : value / power();
        return value;
    };
    const power = (): number => {
        const base = unary();
        if (isOp("^")) {
            pos++;
            return base ** power(); // asociativa por la derecha: 2^3^2 = 2^9
        }
        return base;
    };
    const unary = (): number => {
        if (isOp("-")) { pos++; return -unary(); }
        if (isOp("+")) { pos++; return unary(); }
        return postfix();
    };
    const postfix = (): number => {
        let value = primary();
        while (isOp("%")) { pos++; value /= 100; }
        return value;
    };
    const primary = (): number => {
        const token = tokens[pos++];
        if (!token) throw new Error("incompleta");
        if (token.type === "num") return token.value;
        if (token.value === "(") {
            const value = expr();
            if (!isOp(")")) throw new Error("falta )");
            pos++;
            return value;
        }
        throw new Error("inesperado");
    };

    try {
        const value = expr();
        if (pos !== tokens.length || !Number.isFinite(value)) return null;
        return value;
    } catch {
        return null;
    }
}

const formatter = new Intl.NumberFormat("es-MX", { maximumSignificantDigits: 12 });
export const formatResult = (value: number) => formatter.format(Object.is(value, -0) ? 0 : value);
