# Estoc Object Format

The Estoc Object Format is a layout of CBOR. An object consists of a
type, which is a link, and data, which can be any CBOR data item.
Objects of the same type share one blob; the data is each object's
own. The application defines how to interpret them. A bundle carries an
object together with other blobs.

## 1. Blobs and links

A blob is a sequence of bytes. Its link is the SHA-256 digest of those
bytes [FIPS 180-4]. Outside CBOR, a link is written `sha256:` and the 64
lowercase hexadecimal digits of the digest. The link of the one-byte blob
`a` (`0x61`) is

```
sha256:ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb
```

## 2. Objects

```cddl
object = #6.1701799487([type: link, data: any])  ; 0x656f663f, "eof?"
link   = #6.1701799457(bstr .size 32)            ; 0x656f6621, "eof!"
```

A blob is an object if it encodes exactly one CBOR data item matching
`object` [RFC 8610] [RFC 8949] and every occurrence of tag 1701799457
in that item matches `link`.

The links of the object are all the digests tagged this way at any depth,
including in map keys and the contents of other tags. Byte strings are
opaque.

The format requires no particular CBOR encoding. Two encodings of the
same data item are two objects, each with its own link.

Only an object links to other blobs. The closure of an object is
the object and every blob it links to, directly or through others.

## 3. Bundles

A bundle consists of one object (the root) and any set of other blobs
(the attachments). The attachments are meant to carry blobs of the root's
closure. The format does not require that they do, or that they carry all
of it.

A bundle is encoded as a CBOR sequence [RFC 8742]. The first item is the
root itself, its bytes unchanged. The attachments follow in any order,
each once.

```cddl
attachment = bstr    ; holds the bytes of the attachment
           / object  ; an object itself, its bytes unchanged
```

An attachment that is an object can be written either way. A bundle file
has the extension `.eof`.

## 4. Example

Each blob is given in hexadecimal.

In this 102-byte object, the type links to the blob `note` (`6e6f7465`).
The data is a map with a text string and a link to `a`.

```
da 656f663f                      tag 1701799487
   82                            array of 2
      da 656f6621                tag 1701799457
         58 20                   byte string of 32
            edb465624291e4053c6c5ea4b7eb320dec773e10a57d26b95dcf0564f8e310f8
      a2                         map of 2
         64 74657874             "text"
         65 68656c6c6f           "hello"
         65 61626f7574           "about"
         da 656f6621             tag 1701799457
            58 20                byte string of 32
               ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb
```

Its link is

```
sha256:db2914e11498cb9c198b8f199bf2cb618255f9ce2ce242544725efac3bd63b02
```

The object links to `note` and `a`. Neither is an object, so the closure
consists of these three blobs. A bundle with the object as its root and
`note` and `a` as attachments takes 109 bytes in the following encoding.

```
da656f663f82 da656f66215820
   edb465624291e4053c6c5ea4b7eb320dec773e10a57d26b95dcf0564f8e310f8
   a264746578746568656c6c6f6561626f7574 da656f66215820
   ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb
44 6e6f7465
41 61
```

## References

- [FIPS 180-4] Secure Hash Standard (SHS), NIST, August 2015.
- [RFC 8610] Concise Data Definition Language (CDDL), H. Birkholz,
  C. Vigano and C. Bormann, June 2019.
- [RFC 8742] Concise Binary Object Representation (CBOR) Sequences,
  C. Bormann, February 2020.
- [RFC 8949] Concise Binary Object Representation (CBOR), C. Bormann and
  P. Hoffman, December 2020.
