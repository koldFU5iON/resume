import { Document, Link, Page, StyleSheet, Text, View } from "@react-pdf/renderer"
import { PDF_MONO_STACK, PDF_SANS_STACK, pdfText } from "@/lib/pdf-fonts"
import type { ReactNode } from "react"
import type { List, ListItem, PhrasingContent, RootContent, Table } from "mdast"
import { parseWritingDeskDocument } from "@/modules/writing-desk/blocks/parse"
import { isFlattenableListBlock, simpleListItemInline } from "@/modules/writing-desk/blocks/shape"
import {
  profileForDocumentType,
  type WritingDeskBlockNode,
  type WritingDeskContent,
  type WritingDeskDocumentProfile,
} from "@/modules/writing-desk/blocks/types"
import type { WritingDeskDocumentType } from "@/modules/writing-desk/schema"

const INK = "#2D2D2D"
const MUTED = "#4A4A4A"
const ACCENT = "#B8862E"

const styles = StyleSheet.create({
  page: { fontFamily: PDF_SANS_STACK, color: INK },
  cvPage: {
    fontSize: 10.5,
    lineHeight: 1.42,
    paddingTop: "15mm",
    paddingBottom: "15mm",
    paddingLeft: "16mm",
    paddingRight: "16mm",
  },
  generalPage: {
    fontSize: 10.5,
    lineHeight: 1.45,
    paddingTop: "16mm",
    paddingBottom: "16mm",
    paddingLeft: "16mm",
    paddingRight: "16mm",
  },
  header: {
    borderBottomWidth: 1.2,
    borderBottomColor: ACCENT,
    paddingBottom: 7,
    marginBottom: 12,
  },
  generalHeader: {
    borderBottomWidth: 1,
    borderBottomColor: "#C8C3B8",
    paddingBottom: 7,
    marginBottom: 12,
  },
  name: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 20, lineHeight: 1.1 },
  role: { fontSize: 11.5, marginTop: 2 },
  tagline: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 10.5, marginTop: 1 },
  contact: { fontSize: 9.5, color: MUTED, marginTop: 4 },
  heading1: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 20, lineHeight: 1.15, marginBottom: 8 },
  heading2: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 16, lineHeight: 1.2, marginTop: 8, marginBottom: 6 },
  heading3: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 12.5, marginTop: 6, marginBottom: 4 },
  headingSmall: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 11, marginTop: 5, marginBottom: 3 },
  sectionHeadingWrap: {
    borderBottomWidth: 1,
    borderBottomColor: ACCENT,
    paddingBottom: 2,
    marginTop: 9,
    marginBottom: 5,
  },
  sectionHeadingText: {
    fontFamily: PDF_SANS_STACK, fontWeight: "bold",
    fontSize: 9.5,
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  cvRole: { fontFamily: PDF_SANS_STACK, fontWeight: "bold", fontSize: 11, marginTop: 5, marginBottom: 2 },
  paragraph: { marginBottom: 6 },
  compactParagraph: { marginBottom: 2 },
  list: { marginBottom: 6 },
  compactList: { marginBottom: 3 },
  listItem: { marginBottom: 2.5 },
  listFirstLine: { flexDirection: "row" },
  listRest: { marginLeft: 12 },
  compactListItem: { marginBottom: 1 },
  compactListRow: { flexDirection: "row" },
  marker: { width: 12, color: "#333333" },
  listText: { flex: 1 },
  nestedList: { marginTop: 2, marginLeft: 12 },
  bold: { fontFamily: PDF_SANS_STACK, fontWeight: "bold" },
  italic: { fontFamily: PDF_SANS_STACK, fontStyle: "italic" },
  strike: { textDecoration: "line-through" },
  inlineCode: { fontFamily: PDF_MONO_STACK, fontSize: 9 },
  link: { color: ACCENT, textDecoration: "none" },
  hr: { borderBottomWidth: 1, borderBottomColor: ACCENT, marginVertical: 8 },
  code: {
    fontFamily: PDF_MONO_STACK,
    fontSize: 8.5,
    lineHeight: 1.35,
    backgroundColor: "#F3F1ED",
    padding: 7,
    marginBottom: 8,
  },
  blockquote: { borderLeftWidth: 2, borderLeftColor: "#C8C3B8", paddingLeft: 8, marginBottom: 6 },
  table: { borderTopWidth: 1, borderLeftWidth: 1, borderColor: "#C8C3B8", marginBottom: 8 },
  tableRow: { flexDirection: "row" },
  tableHeader: { backgroundColor: "#F3F1ED" },
  tableCell: { flex: 1, borderRightWidth: 1, borderBottomWidth: 1, borderColor: "#C8C3B8", padding: 4 },
  tableHeaderText: { fontFamily: PDF_SANS_STACK, fontWeight: "bold" },
})

function isSafeHref(href: string): boolean {
  return /^(https?:|mailto:)/i.test(href)
}

function Inline({ nodes }: { nodes: PhrasingContent[] }) {
  return <>{nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.value
      case "emphasis":
        return <Text key={index} style={styles.italic}><Inline nodes={node.children} /></Text>
      case "strong":
        return <Text key={index} style={styles.bold}><Inline nodes={node.children} /></Text>
      case "delete":
        return <Text key={index} style={styles.strike}><Inline nodes={node.children} /></Text>
      case "inlineCode":
        return <Text key={index} style={styles.inlineCode}>{node.value}</Text>
      case "link":
        return isSafeHref(node.url)
          ? <Link key={index} src={node.url} style={styles.link}><Inline nodes={node.children} /></Link>
          : <Inline key={index} nodes={node.children} />
      case "break":
        return "\n"
      case "image":
        return node.alt ?? ""
      case "html":
        return node.value
      case "footnoteReference":
        return `[${node.label ?? node.identifier}]`
      default:
        return "children" in node
          ? <Inline key={index} nodes={node.children as PhrasingContent[]} />
          : null
    }
  })}</>
}

// Swaps out characters the fonts lack, in place. Link targets are left alone.
function makePrintable(node: object) {
  const text = node as { value?: unknown; alt?: unknown; children?: object[] }
  if (typeof text.value === "string") text.value = pdfText(text.value)
  if (typeof text.alt === "string") text.alt = pdfText(text.alt)
  text.children?.forEach(makePrintable)
}

function plainText(node: unknown): string {
  if (!node || typeof node !== "object") return ""
  if ("value" in node && typeof node.value === "string") return node.value
  if ("children" in node && Array.isArray(node.children)) {
    return node.children.map(plainText).join("")
  }
  return ""
}

function listItemInline(item: ListItem): ReactNode {
  const inline = simpleListItemInline(item)
  if (inline) return <Inline nodes={inline} />
  // First paragraph is the item's primary line; anything else (nested lists,
  // extra paragraphs) is rendered by the block-level list renderers.
  const first = item.children[0]
  if (first?.type === "paragraph") return <Inline nodes={first.children} />
  return plainText(item)
}

function InlineList({ list }: { list: List }) {
  return <Text style={styles.paragraph}>{list.children.map((item, index) => (
    <Text key={index}>
      {index > 0 ? " · " : ""}
      {listItemInline(item)}
    </Text>
  ))}</Text>
}

function CompactList({ list }: { list: List }) {
  return <View style={styles.compactList}>{list.children.map((item, index) => (
    // The unbreakable row sits inside its own breakable wrapper, mirroring
    // RegularList. When unbreakable rows are direct children of the list View,
    // React-PDF can split the list at a page edge and stack the deferred rows
    // on top of each other at the bottom of the page.
    <View key={index} style={styles.compactListItem}>
      <View style={styles.compactListRow} wrap={false}>
        <Text style={styles.marker}>•</Text>
        <Text style={styles.listText}>{listItemInline(item)}</Text>
      </View>
    </View>
  ))}</View>
}

function ListItemRest({ children, profile }: { children: ListItem["children"]; profile: WritingDeskDocumentProfile }) {
  if (children.length === 0) return null
  return (
    <View style={styles.listRest}>
      {children.map((child, index) => {
        if (child.type === "paragraph") {
          return <Text key={index} style={styles.compactParagraph}><Inline nodes={child.children} /></Text>
        }
        if (child.type === "list") {
          return <View key={index} style={styles.nestedList}><RegularList list={child} profile={profile} /></View>
        }
        return <View key={index}>{renderNode(child as WritingDeskContent, profile)}</View>
      })}
    </View>
  )
}

function RegularList({ list, profile }: { list: List; profile: WritingDeskDocumentProfile }) {
  return <View style={styles.list}>{list.children.map((item, index) => {
    const [first, ...rest] = item.children
    const firstIsParagraph = first?.type === "paragraph"
    const restChildren = firstIsParagraph ? rest : item.children

    return (
      <View key={index} style={styles.listItem}>
        {/* Only the marker and the item's first line are kept together so long
            nested lists and extra paragraphs can wrap and paginate normally. */}
        <View style={styles.listFirstLine} wrap={false} minPresenceAhead={12}>
          <Text style={styles.marker}>{list.ordered ? `${index + 1}.` : "•"}</Text>
          {first?.type === "paragraph" ? (
            <Text style={styles.listText}><Inline nodes={first.children} /></Text>
          ) : null}
        </View>
        <ListItemRest profile={profile}>{restChildren}</ListItemRest>
      </View>
    )
  })}</View>
}

function TableBlock({ table }: { table: Table }) {
  const rows = table.children
  return (
    <View style={styles.table}>
      {rows.map((row, rowIndex) => (
        <View key={rowIndex} style={rowIndex === 0 ? [styles.tableRow, styles.tableHeader] : styles.tableRow}>
          {row.children.map((cell, cellIndex) => (
            <Text key={cellIndex} style={rowIndex === 0 ? [styles.tableCell, styles.tableHeaderText] : styles.tableCell}>
              <Inline nodes={cell.children} />
            </Text>
          ))}
        </View>
      ))}
    </View>
  )
}

function HeaderBlock({
  block,
  profile,
}: {
  block: WritingDeskBlockNode
  profile: WritingDeskDocumentProfile
}) {
  return (
    <View style={profile === "cv" ? styles.header : styles.generalHeader} wrap={false}>
      {block.children.map((child, index) => {
        if (child.type === "heading") {
          const style = child.depth === 1
            ? styles.name
            : child.depth === 2
              ? styles.role
              : styles.tagline
          return <Text key={index} style={style}><Inline nodes={child.children} /></Text>
        }
        if (child.type === "paragraph") {
          return <Text key={index} style={styles.contact}><Inline nodes={child.children} /></Text>
        }
        return <View key={index}>{renderNode(child, profile)}</View>
      })}
    </View>
  )
}

function renderHeading(node: Extract<RootContent, { type: "heading" }>, profile: WritingDeskDocumentProfile) {
  if (profile === "cv") {
    if (node.depth === 1) return <Text style={styles.heading1}><Inline nodes={node.children} /></Text>
    if (node.depth === 2) {
      return (
        <View style={styles.sectionHeadingWrap} wrap={false} minPresenceAhead={40}>
          <Text style={styles.sectionHeadingText}><Inline nodes={node.children} /></Text>
        </View>
      )
    }
    if (node.depth === 3) {
      return (
        <View wrap={false} minPresenceAhead={24}>
          <Text style={styles.cvRole}><Inline nodes={node.children} /></Text>
        </View>
      )
    }
    return <Text style={styles.headingSmall}><Inline nodes={node.children} /></Text>
  }

  const style = node.depth === 1
    ? styles.heading1
    : node.depth === 2
      ? styles.heading2
      : node.depth === 3
        ? styles.heading3
        : styles.headingSmall
  return <Text style={style}><Inline nodes={node.children} /></Text>
}

function renderSemanticBlock(block: WritingDeskBlockNode, profile: WritingDeskDocumentProfile): ReactNode {
  if (block.blockId === "header") return <HeaderBlock block={block} profile={profile} />
  if (block.blockId === "skills" || block.blockId === "inline-list") {
    if (isFlattenableListBlock(block.children)) {
      const lists = block.children as List[]
      return <>{lists.map((list, index) => <InlineList key={index} list={list} />)}</>
    }
    if (block.children.length === 0) return null
    return <>{renderFallbackChildren(block.children, profile)}</>
  }
  if (block.blockId === "compact-list") {
    if (isFlattenableListBlock(block.children)) {
      const lists = block.children as List[]
      return <>{lists.map((list, index) => <CompactList key={index} list={list} />)}</>
    }
    if (block.children.length === 0) return null
    return <>{renderFallbackChildren(block.children, profile)}</>
  }
  return <>{renderFallbackChildren(block.children, profile)}</>
}

function renderFallbackChildren(children: WritingDeskContent[], profile: WritingDeskDocumentProfile): ReactNode[] {
  return children.map((child, index) => {
    // Nested blocks are unsupported; render their children as ordinary Markdown.
    if (child.type === "writingDeskBlock") {
      return <View key={index}>{renderFallbackChildren(child.children, profile)}</View>
    }
    return <View key={index}>{renderNode(child, profile)}</View>
  })
}

function renderNode(node: WritingDeskContent, profile: WritingDeskDocumentProfile): ReactNode {
  if (node.type === "writingDeskBlock") return renderSemanticBlock(node, profile)

  switch (node.type) {
    case "heading":
      return renderHeading(node, profile)
    case "paragraph":
      return <Text style={styles.paragraph}><Inline nodes={node.children} /></Text>
    case "list":
      return <RegularList list={node} profile={profile} />
    case "table":
      return <TableBlock table={node} />
    case "code":
      return <Text style={styles.code}>{node.value}</Text>
    case "thematicBreak":
      return <View style={styles.hr} />
    case "blockquote":
      return <View style={styles.blockquote}>{node.children.map((child, index) => <View key={index}>{renderNode(child, profile)}</View>)}</View>
    case "html":
      return <Text style={styles.paragraph}>{node.value}</Text>
    case "image":
      return <Text style={styles.paragraph}>{node.alt ?? ""}</Text>
    case "text":
      return <Text style={styles.paragraph}>{node.value}</Text>
    case "definition":
    case "footnoteDefinition":
      return null
    default:
      return "children" in node
        ? <>{node.children.map((child, index) => <View key={index}>{renderNode(child as WritingDeskContent, profile)}</View>)}</>
        : null
  }
}

function renderBlocks(nodes: WritingDeskContent[], profile: WritingDeskDocumentProfile): ReactNode[] {
  const rendered: ReactNode[] = []
  let index = 0

  while (index < nodes.length) {
    const node = nodes[index]
    if (
      profile === "cv" &&
      node.type === "heading" &&
      node.depth === 3 &&
      nodes[index + 1]?.type === "paragraph"
    ) {
      const next = nodes[index + 1] as Extract<RootContent, { type: "paragraph" }>
      // Keep only the heading unbreakable (with a little lead-in room); the
      // paragraph may wrap across a page boundary so a long role summary can
      // never overflow the page.
      rendered.push(
        <View key={index}>
          <View wrap={false} minPresenceAhead={24}>
            <Text style={styles.cvRole}><Inline nodes={node.children} /></Text>
          </View>
          <Text style={styles.compactParagraph}><Inline nodes={next.children} /></Text>
        </View>,
      )
      index += 2
      continue
    }

    rendered.push(<View key={index}>{renderNode(node, profile)}</View>)
    index++
  }

  return rendered
}

export function WritingDeskPDFDocument({
  markdown,
  title,
  documentType,
}: {
  markdown: string
  title?: string
  documentType?: WritingDeskDocumentType | null
}) {
  const document = parseWritingDeskDocument(markdown)
  makePrintable(document)
  const profile = profileForDocumentType(documentType ?? null)

  return (
    <Document title={title}>
      <Page size="A4" style={[styles.page, profile === "cv" ? styles.cvPage : styles.generalPage]}>
        {renderBlocks(document.children, profile)}
      </Page>
    </Document>
  )
}
