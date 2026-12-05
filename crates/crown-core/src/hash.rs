use sha2::{Digest, Sha256};
use std::io::{self, Read};

/// Computes the lowercase hex SHA-256 digest of a byte stream.
pub fn sha256_reader<R: Read>(mut reader: R) -> io::Result<String> {
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut buf)?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn hashes_known_input() {
        let digest = sha256_reader(Cursor::new(b"crown-os")).expect("hash");
        assert_eq!(
            digest,
            "a9d3ce9a6b608a81b19efa24d1ac8e9ba55be370a6a48c54d45bba36bd593925"
        );
    }
}
