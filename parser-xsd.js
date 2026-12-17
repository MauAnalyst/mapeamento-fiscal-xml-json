const fs = require("fs");
const path = require("path");
const { XMLParser } = require("fast-xml-parser");

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true, // Remove o "xs:" das tags para facilitar a leitura
});

const complexTypes = new Map();
const simpleTypes = new Map();
const rootElements = [];
const processedFiles = new Set();

// 1. Lê recursivamente o XSD principal e todos os <xs:include>
function loadXsdFile(filePath) {
  const fullPath = path.resolve(filePath);
  if (processedFiles.has(fullPath) || !fs.existsSync(fullPath)) return;
  processedFiles.add(fullPath);

  const xmlContent = fs.readFileSync(fullPath, "utf-8");
  const parsed = parser.parse(xmlContent);
  const schema = parsed.schema;
  if (!schema) return;

  const baseDir = path.dirname(fullPath);

  // Resolve os <xs:include schemaLocation="..."/>
  const includes = toArray(schema.include);
  for (const inc of includes) {
    if (inc["@_schemaLocation"]) {
      loadXsdFile(path.join(baseDir, inc["@_schemaLocation"]));
    }
  }

  // Indexa todos os complexTypes globais (ex: TNFe, TInfRespTec, TIBSCBS...)
  for (const ct of toArray(schema.complexType)) {
    if (ct["@_name"]) {
      complexTypes.set(ct["@_name"], ct);
    }
  }

  // Indexa todos os simpleTypes globais (ex: TCodUfIBGE, TDec_1302...)
  for (const st of toArray(schema.simpleType)) {
    if (st["@_name"]) {
      simpleTypes.set(st["@_name"], st);
    }
  }

  // Indexa os elementos raiz (ex: <xs:element name="NFe" type="TNFe"/>)
  for (const el of toArray(schema.element)) {
    rootElements.push(el);
  }
}

function toArray(item) {
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

function getDocumentation(node) {
  return node?.annotation?.documentation || "";
}

// 2. Extrai todos os <xs:element> dentro de sequence, choice ou all (recursivo)
function extractChildElements(container) {
  const children = {};
  if (!container) return children;

  for (const el of toArray(container.element)) {
    const name = el["@_name"];
    if (name) {
      children[name] = buildNode(el);
    }
  }

  // Percorre sub-blocos <xs:sequence> e <xs:choice> aninhados
  for (const seq of toArray(container.sequence)) {
    Object.assign(children, extractChildElements(seq));
  }
  for (const choice of toArray(container.choice)) {
    Object.assign(children, extractChildElements(choice));
  }

  return children;
}

// 3. Constrói dinamicamente o objeto de cada tag e seus filhos
function buildNode(elementNode, visitedTypes = new Set()) {
  const typeName = elementNode["@_type"];
  let complexDef = elementNode.complexType;

  // Se o tipo for referenciado (ex: type="TNFe"), busca no mapa global
  if (!complexDef && typeName && complexTypes.has(typeName)) {
    if (visitedTypes.has(typeName)) {
      return { _circularRef: typeName }; // Evita loop infinito
    }
    visitedTypes = new Set(visitedTypes);
    visitedTypes.add(typeName);
    complexDef = complexTypes.get(typeName);
  }

  // Monta os metadados úteis para o seu drawer lateral
  const nodeData = {
    doc: getDocumentation(elementNode) || getDocumentation(complexDef),
    type: typeName || (complexDef ? "complexType" : "string"),
    minOccurs: elementNode["@_minOccurs"] ?? "1",
    maxOccurs: elementNode["@_maxOccurs"] ?? "1",
  };

  // Se for um grupo com filhos (complexType), resolve os filhos recursivamente
  if (complexDef) {
    const children = {};
    if (complexDef.sequence) {
      Object.assign(children, extractChildElements(complexDef.sequence));
    }
    if (complexDef.choice) {
      Object.assign(children, extractChildElements(complexDef.choice));
    }
    // Caso tenha <xs:complexContent><xs:extension base="...">
    const ext = complexDef.complexContent?.extension;
    if (ext) {
      if (ext["@_base"] && complexTypes.has(ext["@_base"])) {
        const baseNode = buildNode({ "@_type": ext["@_base"] }, visitedTypes);
        Object.assign(children, baseNode.children || {});
      }
      if (ext.sequence)
        Object.assign(children, extractChildElements(ext.sequence));
      if (ext.choice) Object.assign(children, extractChildElements(ext.choice));
    }

    if (Object.keys(children).length > 0) {
      nodeData.children = children;
    }
  }

  return nodeData;
}

// --- EXECUÇÃO ---
// Aponte para o arquivo raiz do pacote (ex: nfe_v4.00.xsd ou leiauteNFe_v4.00.xsd)
const entradaXsd = "./nfe_v4.00.xsd";
loadXsdFile(entradaXsd);

const arvoreFinal = {};

// Se o arquivo raiz tiver <xs:element name="NFe">, parte dele; senão, usa TNFe
if (rootElements.length > 0) {
  for (const rootEl of rootElements) {
    arvoreFinal[rootEl["@_name"]] = buildNode(rootEl);
  }
} else if (complexTypes.has("TNFe")) {
  arvoreFinal["NFe"] = buildNode({ "@_name": "NFe", "@_type": "TNFe" });
}

fs.writeFileSync(
  "nfe-estrutura.json",
  JSON.stringify(arvoreFinal, null, 2),
  "utf-8",
);
console.log("JSON gerado com sucesso em nfe-estrutura.json!");
