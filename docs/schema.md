# Estoc Schema

Estoc Schema is one way to interpret the objects of the
[Estoc Object Format](object-format.md). A schema object describes the
fields of a data object.

Both kinds are written in the core deterministic encoding of
[RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1).
An object in any other encoding is neither. The same schema, or the same
data under one schema, therefore has one link.

An object that qualifies as neither kind remains an object with its links.

## 1. Schema objects

The schema root is the 12-byte blob `Estoc Schema` (UTF-8). It is not an
object. Its link is

```
sha256:dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78
```

An object is a schema object if its descriptor links to the schema root
and its data matches the CDDL rule `schema` [RFC 8610].

```cddl
schema = { title: tstr, fields: { * tstr => field } }
field  = { scalar, ? optional: true }
       / { "type" => "array" / "set", items: { scalar } }
scalar = ( "type" => "link" / "bytes" / "boolean"
        // "type" => "integer", ? format: "unix-milliseconds"
        // "type" => "string", ? format: "date" )
```

- `title` sets apart schemas that have the same fields. No data is
  validated against it.
- `fields` maps the name of each field to its type.
- `format` gives a value a meaning without changing which values fit.
  A string of the format `date` is a calendar date written as an
  [RFC 3339 `full-date`](https://www.rfc-editor.org/rfc/rfc3339#section-5.6).
  An integer of the format `unix-milliseconds` counts milliseconds since
  the Unix epoch.
- A `link` field does not say what the linked blob is.

## 2. Data objects

An object is a data object if its descriptor links to a schema object
and its data is a map that fits the schema. A map fits exactly when all
three conditions hold.

- Every key names a field of the schema.
- Every field that is not optional is present.
- Every value has the type of its field.

| type | value |
| --- | --- |
| `link` | a link |
| `bytes` | a byte string |
| `integer` | an integer |
| `string` | a text string |
| `boolean` | `true` or `false` |
| `array` | an array of values of the type specified by `items` |
| `set` | an `array` whose item encodings strictly increase, bytewise |

## 3. Example

Each blob is given in hexadecimal.

The schema root is `4573746f6320536368656d61`.

This 83-byte schema object has the title `Note` and one field, `text`, of
the type `string`.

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

This 57-byte data object of that schema has the data `{"text": "hello"}`.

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

The closure of the data object consists of the data object, the schema
object and the schema root.

## References

- [RFC 3339] Date and Time on the Internet: Timestamps, G. Klyne and
  C. Newman, July 2002.
- [RFC 8610] Concise Data Definition Language (CDDL), H. Birkholz,
  C. Vigano and C. Bormann, June 2019.
- [RFC 8949] Concise Binary Object Representation (CBOR), C. Bormann and
  P. Hoffman, December 2020.
