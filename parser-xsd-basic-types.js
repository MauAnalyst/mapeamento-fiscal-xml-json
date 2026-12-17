const fs = require("fs");
const path = require("path");
const { XMLParser } = require("fast-xml-parser");

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true, // Remove o "xs:" das tags
});

const tiposBasicos = {};

function toArray(item) {
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

function getDocumentation(node) {
  const doc = node?.annotation?.documentation;
  if (!doc) return "";
  // Se houver múltiplas tags <xs:documentation>, junta o texto
  if (Array.isArray(doc))
    return doc
      .map((d) => (typeof d === "object" ? d["#text"] : d))
      .join(" ")
      .trim();
  return (typeof doc === "object" ? doc["#text"] : doc).toString().trim();
}

function parseSimpleTypesFromFile(filePath) {
  if (!fs.existsSync(filePath)) {
    console.warn(`Aviso: Arquivo não encontrado -> ${filePath}`);
    return;
  }

  const xmlContent = fs.readFileSync(filePath, "utf-8");
  const parsed = parser.parse(xmlContent);
  const schema = parsed.schema;
  if (!schema) return;

  for (const st of toArray(schema.simpleType)) {
    const name = st["@_name"];
    if (!name) continue;

    const info = {
      doc: getDocumentation(st),
    };

    // 1. Trata <xs:restriction base="..."> (caso mais comum na SEFAZ)
    if (st.restriction) {
      const rest = st.restriction;
      info.base = rest["@_base"] || "xs:string";

      // Regex de validação (<xs:pattern value="[0-9]{7}"/>)
      if (rest.pattern) {
        const patterns = toArray(rest.pattern).map((p) => p["@_value"]);
        info.pattern = patterns.length === 1 ? patterns[0] : patterns;
      }

      // Lista de valores permitidos (<xs:enumeration value="51"/>)
      if (rest.enumeration) {
        info.enum = toArray(rest.enumeration).map((e) => {
          const item = { value: e["@_value"] };
          const enumDoc = getDocumentation(e);
          if (enumDoc) item.doc = enumDoc; // Captura descrição do código, se houver no XSD
          return item;
        });
      }

      // Tamanhos e limites numéricos
      if (rest.minLength) info.minLength = Number(rest.minLength["@_value"]);
      if (rest.maxLength) info.maxLength = Number(rest.maxLength["@_value"]);
      if (rest.length) info.length = Number(rest.length["@_value"]);
      if (rest.minInclusive) info.minInclusive = rest.minInclusive["@_value"];
      if (rest.maxInclusive) info.maxInclusive = rest.maxInclusive["@_value"];
      if (rest.whiteSpace) info.whiteSpace = rest.whiteSpace["@_value"];
    }

    // 2. Trata <xs:union memberTypes="..."> (usado quando um campo aceita dois padrões diferentes)
    if (st.union) {
      info.union = st.union["@_memberTypes"]?.split(/\s+/) || [];
    }

    tiposBasicos[name] = info;
  }
}

// --- EXECUÇÃO ---
// Passe todos os arquivos de tipos básicos do pacote da SEFAZ
const arquivosDeTipos = [
  "./tiposBasico_v4.00.xsd",
  "./DFeTiposBasicos_v1.00.xsd",
];

for (const arquivo of arquivosDeTipos) {
  parseSimpleTypesFromFile(path.resolve(arquivo));
}

fs.writeFileSync(
  "tipos-basicos.json",
  JSON.stringify(tiposBasicos, null, 2),
  "utf-8",
);
console.log(
  `Sucesso! ${Object.keys(tiposBasicos).length} tipos básicos extraídos para tipos-basicos.json`,
);
