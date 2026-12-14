# Estoc Object Format

The Estoc Object Format writes data as objects: CBOR data items that link
to other blobs by their SHA-256 hash. Any CBOR decoder reads an object,
any program finds the links an object holds without knowing what its data
means, and data that a schema reads as fields is written one way, and so
has one link.

## 1. Reading

Bytes are read in four steps, each from what the step before gives:

1. **Items**: the bytes are a CBOR sequence [RFC 8742].
2. **Object**: an item is an object, of a descriptor, data and links
   (section 3).
3. **Schema**: the descriptor names a schema (section 4).
4. **Fields**: the schema reads the data as fields and validates them
   (section 5).

What a step refuses leaves the steps before it standing. An object whose
schema is refused, or whose schema reads no fields of its data, is still
an object, with its descriptor and its links.

## 2. Blobs and links

A blob is a sequence of bytes. Its link is the SHA-256 digest of those
bytes [FIPS 180-4]. Outside CBOR, a link is written `sha256:` and the 64
lowercase hexadecimal digits of the digest. The link of the one-byte blob
`a` (`0x61`) is

```
sha256:ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb
```

Only an object links to other blobs. The closure of a blob is the blob and
every blob it links to, directly or through others.

## 3. Objects

```cddl
object = #6.1701799487([descriptor: link, data: any])  ; 0x656f663f, "eof?"
link   = #6.1701799457(bstr .size 32)                  ; 0x656f6621, "eof!"
```

- An object is a data item of the shape `object` [RFC 8610]. A blob is an
  object when its bytes are a sequence of one item, and that item is an
  object.
- The data is any data item. The format gives it no meaning: the schema
  that the descriptor names reads it.
- The links of an object are its descriptor and every tag 1701799457 in
  its data at any depth, in the keys of maps and the content of other tags
  included. Each of these tags holds a byte string of 32 bytes; an item
  where one holds anything else is no object. The content of a byte string
  is not read, even where it is CBOR.
- An object is held to no encoding. Its link is that of its bytes as they
  are written.

## 4. Schemas

The descriptor of an object names its schema.

- The schema root is the 12-byte blob `Estoc Schema` (UTF-8), which is no
  object. An object whose descriptor is the link of the schema root is a
  schema, and the root reads its data as a schema document.
- Any other descriptor is the link of a schema. Where the blob it links to
  is not a schema whose fields are a schema document, the schema is
  refused.

A schema document is fields of two names, and no others:

- `title`: a text string. It sets apart two schemas of the same fields; no
  data is validated against it.
- `fields`: a map from the name of each field to a map that says what the
  field holds:
  - `type`: one of `link`, `bytes`, `integer`, `string`, `boolean`,
    `array` and `set`.
  - `items`: for an `array` or a `set`, a map of the `type` of its items,
    which is neither of those two, and optionally their `format`. Only an
    `array` or a `set` has items.
  - `format`: `unix-milliseconds` for an `integer` and `date` for a
    `string`. A format says what the values mean and validates nothing.
    The other types have no format.
  - `optional`: `true` where the field may be left out. An `array` or a
    `set` is not optional, as one that holds nothing says what a field
    left out would.

A field names no schema for what it links to, so data is validated with
its own schema alone.

## 5. Fields

The fields of an object are its data, read by its schema.

- The data is a map whose keys are text strings. Each value in it, at any
  depth, is `true` or `false`, an integer, a text string, a byte string, a
  link, an array, or a map whose keys are text strings. Data of any other
  kind, such as a float, `null` or a tag other than that of a link, has no
  fields.
- The bytes of the object are, in full, the object of its descriptor and
  fields in the core deterministic encoding of
  [RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1).
  An object written any other way has no fields and is not normalized, so
  the same fields under one descriptor are one blob, with one link.

Fields fit a schema when they hold each field that is not optional, no
name that is not a field, and under each name a value of the type of that
field:

| type | value |
| --- | --- |
| `link` | a link |
| `bytes` | a byte string |
| `integer` | an integer |
| `string` | a text string |
| `boolean` | `true` or `false` |
| `array` | an array of values of the type of its `items` |
| `set` | an array of values of the type of its `items`, each held once, in the order of their bytes |

The items of a set are ordered by their bytes in the deterministic
encoding, bytewise, as that encoding orders the keys of a map.

## 6. Bundles

A bundle carries blobs together, as a file or as the body of a message,
with one object as the way in: its root. It is a CBOR sequence of

1. the root, and
2. zero or more byte strings, each holding the bytes of one blob.

The bytes of the first item, as they are written, are the blob of the
root. No blob appears twice, the root included. The order of the blobs
after the root is free, so a bundle has no link of its own and goes by the
link of its root. A bundle need not hold the closure of its root. A file
that holds a bundle is named with the extension `.eof`.

## 7. Versions

The format has no version number; its two tags name it. A change to which
items are objects, or to what they link to, another hash included, comes
with other tags. A change that gives a schema already written another
meaning comes with another schema root.

## 8. Examples

Each example is given in hexadecimal.

### 8.1 A schema

The schema root `Estoc Schema` is `4573746f6320536368656d61`, and its link
is

```
sha256:dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78
```

The schema of the document
`{"title": "Note", "fields": {"text": {"type": "string"}}}` is 83 bytes:

```
da 656f663f                      tag 1701799487
   82                            array of 2
      da 656f6621                tag 1701799457
         58 20                   byte string of 32
            dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78
      a2                         map of 2
         65 7469746c65           "title"
         64 4e6f7465             "Note"
         66 6669656c6473         "fields"
         a1                      map of 1
            64 74657874          "text"
            a1                   map of 1
               64 74797065       "type"
               66 737472696e67   "string"
```

Its link is

```
sha256:ba6f1f19d6766beb21b9e37fe2d5093e0ab881f9ac47c207a10d8f72aee3cbaa
```

### 8.2 An object

The object of the fields `{"text": "hello"}`, written to the schema of
section 8.1, is 57 bytes:

```
da 656f663f                      tag 1701799487
   82                            array of 2
      da 656f6621                tag 1701799457
         58 20                   byte string of 32
            ba6f1f19d6766beb21b9e37fe2d5093e0ab881f9ac47c207a10d8f72aee3cbaa
      a1                         map of 1
         64 74657874             "text"
         65 68656c6c6f           "hello"
```

Its link is

```
sha256:783a20ffcf417231efaab803c6d479316350ed731e73306b78450362dabbe6ce
```

It links to the schema, and its closure is the object, the schema and the
schema root.

### 8.3 Objects without fields

Each row is the object of the first 45 bytes of section 8.2 and then the
data given. Each links to the schema of section 8.1, and the schema reads
no fields of it.

| data | link | why |
| --- | --- | --- |
| `f93e00` | `sha256:d797949a5c560baa63f0fc7aa957f3b7dc8d9ef6867e7599bd567ddf965404a4` | `1.5` is no map |
| `a17804746578746568656c6c6f` | `sha256:246860e4579de2b6b16e8fb6bb1af695d7baccdcfd94101f671e3ca7b07c9f22` | the key `"text"` gives its length in a longer head |

### 8.4 A bundle

The closure of the object of section 8.2, as a bundle of 155 bytes: the
object, then the schema and the schema root as byte strings.

```
da656f663f82da656f66215820ba6f1f19d6766beb21b9e37fe2d5093e0ab881f9ac47c207a10d8f72aee3cbaa
   a164746578746568656c6c6f
58 53 da656f663f82da656f66215820dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78
      a2657469746c65644e6f7465666669656c6473a16474657874a1647479706566737472696e67
4c 4573746f6320536368656d61
```

It goes by the link of the object of section 8.2.

## References

- [FIPS 180-4] Secure Hash Standard (SHS), NIST, August 2015.
- [RFC 8610] Concise Data Definition Language (CDDL), H. Birkholz,
  C. Vigano and C. Bormann, June 2019.
- [RFC 8742] Concise Binary Object Representation (CBOR) Sequences,
  C. Bormann, February 2020.
- [RFC 8949] Concise Binary Object Representation (CBOR), C. Bormann and
  P. Hoffman, December 2020.
