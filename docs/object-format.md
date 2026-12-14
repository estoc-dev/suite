# Estoc Object Format

The Estoc Object Format writes data as blobs that link to each other by
hash. An object is one CBOR data item that holds the link of its
descriptor and its data, so any CBOR decoder reads it. This document says
which bytes are an object, what an object links to, and how blobs travel
together in a bundle.

The format gives data no meaning. What the data of an object means, and
which data fits, is up to its descriptor and to the program that reads
it. Schemas, the descriptors that Estoc writes, are specified apart.

## 1. Blobs and links

A blob is a sequence of bytes. Its link is the SHA-256 digest of those
bytes [FIPS 180-4]. A link names one blob, and the blob it names does not
change.

In CBOR, a link is tag 1701799457 (`0x656f6621`, "eof!" in ASCII) around
a byte string of the 32 bytes of the digest. It is not tag 18300, which
IANA registers for a SHA-256 hash: a link says more than a hash does, as
the blob it names belongs to the closure of what holds it (section 3).

Outside CBOR, a link is written as text: `sha256:` and the 64 lowercase
hexadecimal digits of the digest. The link of the one-byte blob `a`
(`0x61`) is

```
sha256:ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb
```

## 2. Objects

An object is a blob whose bytes are, in full, one CBOR data item
[RFC 8949]:

```
1701799487([descriptor, data])
```

- Tag 1701799487 (`0x656f663f`, "eof?" in ASCII) marks the object, and
  its content is an array of two items.
- `descriptor` is a link. The format gives it no meaning beyond that: it
  names what the data is written to, and a reader that does not know the
  descriptor reads the data as CBOR and no more.
- `data` is a CBOR data item, as section 4 says.

So the bytes of every object start with the same 13 bytes,
`da 65 6f 66 3f 82 da 65 6f 66 21 58 20`, followed by the 32 bytes of the
digest of its descriptor and then its data. A blob of any other bytes is
not an object. It is still a blob, and an object may link to it.

## 3. Links and closures

The links of an object are its descriptor and every link in its data at
any depth: in arrays, in the keys and the values of maps, and in the
content of tags. A blob that is not an object holds no links. A byte
string that holds a digest, and a text string that reads as a link, are
not links.

The closure of a blob is the blob and every blob it links to, directly or
through others.

## 4. Data

Data is a CBOR data item of the generic data model ([RFC 8949 section
2](https://www.rfc-editor.org/rfc/rfc8949#section-2)): integers from
-2^64 to 2^64 - 1, byte strings, text strings, arrays, maps with keys of
any type, tags, floats and simple values, `false`, `true`, `null` and
`undefined` among them. It need not be a map.

Data holds to these rules:

- A text string, a key of a map included, is valid UTF-8
  ([RFC 8949 section 5.3.1](https://www.rfc-editor.org/rfc/rfc8949#section-5.3.1)).
- A map holds no key twice
  ([RFC 8949 section 5.6](https://www.rfc-editor.org/rfc/rfc8949#section-5.6)).
  As data has one encoding (section 5), two keys are the same when their
  bytes are.
- Tag 1701799457 holds a byte string of 32 bytes, and nothing else.
- Tag 1701799487 does not appear in data. An object is a blob as a whole,
  and one object reaches another by its link.

The format reads any other tag as its number and its content, and checks
nothing of the content: whether the content is valid for the tag
([RFC 8949 section 5.3.2](https://www.rfc-editor.org/rfc/rfc8949#section-5.3.2))
is left to the reader. Data is compared in the generic data model, so two
items that a tag would read as one value, such as the bignum `2(h'01')`
and the integer `1`, are different data and make different objects. The
integer `1` and the float `1.0` are different data as well.

A reader that cannot hold a value it decodes, such as an integer beyond
the range of its numbers, refuses the object, and does not read another
value in its place.

## 5. Deterministic encoding

An object is written one way: in the core deterministic encoding of
[RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1),
with every NaN written alike. A reader refuses bytes that break any of
these rules, and does not normalize them, so that data has one encoding
and an object one link.

- Every argument is in its shortest form: the value of an integer, the
  length of a string, an array or a map, the number of a tag, and the
  value of a simple value.
- Every string, array and map has a definite length.
- The keys of a map are in the bytewise lexicographic order of their
  encodings.
- A float is written in the shortest of 16, 32 and 64 bits that holds its
  value exactly. `-0.0` is written `f9 80 00`, apart from `0.0`. Every NaN
  is written `f9 7e 00`, and a NaN of another sign or payload is refused.
- The bytes of an object hold one data item and nothing after it.

## 6. Bundles

A bundle carries blobs together, as a file or as the body of a message,
with one object as the way in: its root.

A bundle is a sequence of CBOR data items with nothing between them:

1. The bytes of the root, which is an object (section 2).
2. Zero or more byte strings, each holding the bytes of one blob, each of
   definite length with its length in its shortest form.

No blob appears twice, the root included. A reader refuses a bundle whose
first item is not an object, or that holds anything else after it.

The bytes of an object, as they are, are a bundle that holds its root
alone. The order of the blobs after the root is free, so a bundle has no
link of its own; it goes by the link of its root. The format does not ask
a bundle to hold the closure of its root, nor refuse blobs outside it.

A file that holds a bundle is named with the extension `.eof`.

## 7. Versions

The format has no version number; its two tags name it. A change to which
bytes are objects, or to what they link to, comes with other tags, and a
link by another hash comes with another tag as well. Bytes written to
this document read the same way after such a change.

## 8. Examples

Each example is given in hexadecimal. The descriptor in all of them is the
link of the 10-byte blob `descriptor` (ASCII):

```
sha256:194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea1
```

### 8.1 An object

The object of the data `{"text": "hello"}` is 57 bytes:

```
da 656f663f                  tag 1701799487
   82                        array of 2
      da 656f6621            tag 1701799457
         58 20               byte string of 32
            194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea1
      a1                     map of 1
         64 74657874         "text"
         65 68656c6c6f       "hello"
```

Its link is

```
sha256:30b69e7e915bb6545eb75447fcbca6476ffe2d39a3ccd59b56b71fd1eeb5191f
```

The object of the data `0` is the same 45 bytes before the data, then
`00`, and its link is

```
sha256:049a551c45f34ce4058770c07508e2e6e3882401ff948a3643507b56fbf232d4
```

### 8.2 Data written

Each row is data and the bytes written for it, which follow the first 45
bytes of an object above.

| data | bytes |
| --- | --- |
| `{"text": "hello"}` | `a164746578746568656c6c6f` |
| `0` | `00` |
| `2^64 - 1` | `1bffffffffffffffff` |
| `-(2^64)` | `3bffffffffffffffff` |
| `{1: "a", "a": 1}` | `a2016161616101` |
| `{"b": 1, "aa": 3, "a": 2}` | `a361610261620162616103` |
| `1.0` | `f93c00` |
| `1.5` | `f93e00` |
| `100000.0` | `fa47c35000` |
| `0.1` | `fb3fb999999999999a` |
| `-0.0` | `f98000` |
| NaN | `f97e00` |
| `null` | `f6` |
| `undefined` | `f7` |
| `simple(16)` | `f0` |
| `2(h'01')` | `c24101` |
| `42(h'00')` | `d82a4100` |
| a map from the link of `a` to `1` | `a1da656f66215820ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb01` |

The links of the object of the last row are the descriptor and the link
of `a`.

### 8.3 Data refused

A reader refuses an object whose data is written as any of these.

| bytes | why |
| --- | --- |
| `1801` | an integer in a longer head |
| `d9002a4100` | the number of a tag in a longer head |
| `f810` | a simple value in two bytes |
| `a2616201616101` | keys out of order |
| `a262616101616201` | a longer key before a shorter one |
| `a2616101616101` | a key held twice |
| `9f01ff` | an array of indefinite length |
| `7f6161ff` | a text string of indefinite length |
| `fa3fc00000` | `1.5` in 32 bits |
| `f97e01` | a NaN with a payload |
| `fb7ff8000000000000` | a NaN in 64 bits |
| `61ff` | a text string that is not UTF-8 |
| `63eda080` | a surrogate written in UTF-8 |
| `da656f6621581f` and 31 zero bytes | a link of 31 bytes |
| `da656f66216161` | a link around a text string |
| `da656f663f82da656f66215820194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea1a0` | an object in data |

### 8.4 Objects refused

| bytes | why |
| --- | --- |
| the object of `0` and `00` | a byte after the object |
| `db00000000656f663f82da656f66215820194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea100` | the tag of an object in a longer head |
| `82da656f66215820194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea100` | a descriptor and data under no tag |
| `da656f663f81da656f66215820194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea1` | a descriptor without data |
| `da656f663f826473656c6600` | a descriptor that is a text string |
| `da656f663f825820194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea100` | a descriptor that is a digest without the tag of a link |

### 8.5 A bundle

The object of the data `{"a": <the link of a>}`, followed by the blob `a`
and the blob `descriptor`:

```
da656f663f82da656f66215820194b520dc30384b3fc233e123778835e2adc362d91c6e33015ed3db2379d7ea1
   a1 6161 da656f66215820ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb
41 61
4a 64657363726970746f72
```

It goes by the link of its root,

```
sha256:df78757908f82025bbc295ad1dee1898cd0f1198b12bdeadd981379beabe9c8f
```

and holds the closure of its root.

## References

- [FIPS 180-4] Secure Hash Standard (SHS), NIST, August 2015.
- [RFC 8949] Concise Binary Object Representation (CBOR), C. Bormann and
  P. Hoffman, December 2020.
