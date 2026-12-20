use super::*;

#[test]
fn reads_a_number_and_its_total_as_a_field_writes_them() {
    assert_eq!(numbers("3"), Some((3, None)));
    assert_eq!(numbers("03/12"), Some((3, Some(12))));
    assert_eq!(numbers(" 03 / 12 "), Some((3, Some(12))));
    assert_eq!(numbers("03\u{0}12"), Some((3, Some(12))));
    for text in ["", "A1", "3/", "/12", "3/twelve", "-1"] {
        assert_eq!(numbers(text), None, "{text:?}");
    }
}

#[test]
fn the_same_numbers_written_otherwise() {
    assert!(same_numbers("3/12", "03/12"));
    assert!(same_numbers("3", "003"));
    // Written the same: nothing to put back.
    assert!(!same_numbers("03", "03"));
    assert!(!same_numbers("3/12", "03"));
    assert!(!same_numbers("4", "03"));
    assert!(!same_numbers("A1", "A01"));
}

#[test]
fn vorbis_fields_mean_a_number_and_a_total() {
    let fields = |list: &[(&str, &str)]| -> Vec<(String, String)> {
        list.iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect()
    };
    let number = "TRACKNUMBER";
    assert_eq!(
        vorbis_numbers(&fields(&[("TRACKNUMBER", "03/12")]), number),
        Some((3, Some(12)))
    );
    assert_eq!(
        vorbis_numbers(
            &fields(&[("tracktotal", "12"), ("TrackNumber", "03")]),
            number
        ),
        Some((3, Some(12)))
    );
    assert_eq!(
        vorbis_numbers(&fields(&[("TRACKNUMBER", "3")]), number),
        Some((3, None))
    );
    assert_eq!(
        vorbis_numbers(&fields(&[("TRACKTOTAL", "12")]), number),
        None
    );
    assert_eq!(
        vorbis_numbers(&fields(&[("TRACKNUMBER", "A1")]), number),
        None
    );
}
