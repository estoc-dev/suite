# Estoc Object Format

The Estoc Object Format is a layout of CBOR. An object is a descriptor and
data: the descriptor is a link, and is what the object has in common with
every other object of the same descriptor; the data is the object's own.
What a descriptor says of the data, and how the data is read, are for the
application to define. An object can be followed by attachments, which
carry the blobs it links to.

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
object = #6.1701799487([descriptor: link, data: any])  ; 0x656f663f, "eof?"
link   = #6.1701799457(bstr .size 32)                  ; 0x656f6621, "eof!"
```

- An object is a CBOR data item of the shape `object` [RFC 8610]
  [RFC 8949]. A blob is an object when its bytes are one such item.
- The descriptor is a link, so that objects of the same descriptor share
  one blob that says what they are. The format does not say what that
  blob is.
- The data is any data item. The format gives it no meaning and holds it
  to no encoding: the link of an object is that of its bytes as they are
  written.
- The links of an object are its descriptor and every tag 1701799457 in
  its data at any depth, in the keys of maps and the content of other tags
  included. Each of these tags holds a byte string of 32 bytes; an item
  where one holds anything else is no object. The content of a byte string
  is not read, even where it is CBOR.

Only an object links to other blobs. The closure of a blob is the blob and
every blob it links to, directly or through others. Any program finds the
closure of an object without knowing what its descriptor or its data mean.

## 3. Attachments

An object can be followed by attachments: byte strings, each holding the
bytes of one blob. The object and its attachments are a CBOR sequence
[RFC 8742], named a bundle, and as a file it has the extension `.eof`.

The attachments are there to carry the closure of the object, so that a
reader is given what the object links to along with it. They need not
carry all of it. No blob appears twice, the object included, and the
order of the attachments is free, so a bundle has no link of its own and
goes by the link of its object.

## 4. Example

Each blob is given in hexadecimal.

The object whose descriptor is the link of the blob `note` (`6e6f7465`),
and whose data is a map of a text string and a link to the blob `a`, is
102 bytes:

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

It links to the blobs `note` and `a`. Neither is an object, so its closure
is these three blobs. With the other two as attachments, it is a bundle of
109 bytes:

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
