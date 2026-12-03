import 'dart:convert';
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:csv/csv.dart';

typedef Data = Map<String, dynamic>;
const kinds = {
  'home': 'Home',
  'experience': 'Home highlights',
  'documents': 'Documents',
  'projects': 'Projects',
  'books': 'Books',
  'writing': 'Writing',
  'travel': 'Travel',
  'quotes': 'Background quotes',
};

enum Publication {
  draft('drafts', 'Draft'),
  public('publicContent', 'Public'),
  family('familyContent', 'Family');

  const Publication(this.path, this.label);
  final String path;
  final String label;
}

const uploadChunkSize = 512 * 1024;
const uploadLimit = 8 * uploadChunkSize;

class Upload {
  const Upload(this.name, this.bytes);
  final String name;
  final Uint8List bytes;
}

class Record {
  const Record(this.id, this.data, this.live, this.hasDraft);
  final String id;
  final Data data;
  final Publication live;
  final bool hasDraft;

  String get title {
    final en = translation(data, 'en', 'title');
    return en.isNotEmpty ? en : translation(data, 'pt', 'title');
  }
}

String translation(Data data, String language, String key) {
  final translated = data[language];
  return translated is Map ? (translated[key] as String? ?? '') : '';
}

String slugify(String value) {
  const base = 'aaaaaaaceeeeiiiinoooooouuuuyy';
  const marks = 'áàâãäåāçéèêëíìîïñóòôõöōúùûüýÿ';
  var slug = value.toLowerCase();
  for (var i = 0; i < marks.length; i++) {
    slug = slug.replaceAll(marks[i], base[i]);
  }
  slug = slug.replaceAll(RegExp(r'[^a-z0-9]+'), '-');
  slug = slug.replaceAll(RegExp(r'^-+|-+$'), '');
  if (slug.length > 100)
    slug = slug.substring(0, 100).replaceFirst(RegExp(r'-+$'), '');
  return slug;
}

class Store {
  Store(this.db);
  final FirebaseFirestore db;

  Future<bool> isOwner(String uid) async {
    try {
      final result = await db
          .doc('config/owner')
          .get(const GetOptions(source: Source.server));
      return result.data()?['uid'] == uid;
    } on FirebaseException catch (error) {
      if (error.code == 'permission-denied') return false;
      rethrow;
    }
  }

  Future<List<Record>> records(String kind) async {
    final lists = await Future.wait(Publication.values.map((scope) => db
        .collection(scope.path)
        .where('kind', isEqualTo: kind)
        .get(const GetOptions(source: Source.server))));
    final records = <String, Record>{};
    for (final scope in [
      Publication.public,
      Publication.family,
      Publication.draft
    ]) {
      for (final item in lists[scope.index].docs) {
        records[item.id] = Record(
          item.id,
          item.data(),
          scope == Publication.draft
              ? records[item.id]?.live ?? Publication.draft
              : scope,
          scope == Publication.draft,
        );
      }
    }
    return records.values.toList()
      ..sort((a, b) => a.title.toLowerCase().compareTo(b.title.toLowerCase()));
  }

  Future<bool> exists(String id) async {
    final matches = await Future.wait(
        Publication.values.map((scope) => db.doc('${scope.path}/$id').get()));
    return matches.any((result) => result.exists);
  }

  Future<void> save(String id, Data data, Publication audience,
      {Upload? upload}) async {
    if (supportsAttachment(id)) {
      await writeWithAttachment(id, audience, data, upload);
      return;
    }
    final values = <String, dynamic>{
      ...data,
      'updatedAt': FieldValue.serverTimestamp()
    };
    final batch = db.batch();
    batch.set(db.doc('${audience.path}/$id'), values);
    if (audience != Publication.draft) {
      for (final other
          in Publication.values.where((value) => value != audience)) {
        batch.delete(db.doc('${other.path}/$id'));
      }
    }
    await batch.commit();
  }

  Future<void> unpublish(Record record) async {
    if (supportsAttachment(record.id)) {
      await writeWithAttachment(record.id, Publication.draft, record.data, null,
          unpublish: true);
      return;
    }
    final batch = db.batch();
    batch.set(db.doc('drafts/${record.id}'),
        {...record.data, 'updatedAt': FieldValue.serverTimestamp()});
    batch.delete(db.doc('publicContent/${record.id}'));
    batch.delete(db.doc('familyContent/${record.id}'));
    await batch.commit();
  }

  Future<void> delete(String id) async {
    if (supportsAttachment(id)) {
      await writeWithAttachment(id, null, null, null);
      return;
    }
    final batch = db.batch();
    for (final scope in Publication.values) {
      batch.delete(db.doc('${scope.path}/$id'));
    }
    await batch.commit();
  }

  bool supportsAttachment(String id) =>
      id.startsWith('documents--') || id == 'home--profile';

  Future<void> writeWithAttachment(
      String entry, Publication? audience, Data? data, Upload? upload,
      {bool unpublish = false}) async {
    final ref =
        db.collection('documentFiles').doc(entry).collection('versions');
    final version = upload == null ? null : ref.doc().id;
    await db.runTransaction((transaction) async {
      final records = <Publication, Data>{};
      for (final scope in Publication.values) {
        final snapshot = await transaction.get(db.doc('${scope.path}/$entry'));
        if (snapshot.data() case final Data value) records[scope] = value;
      }
      final values = data == null
          ? null
          : {...data, 'updatedAt': FieldValue.serverTimestamp()};
      final previousId = (values?['attachment'] as Map?)?['id'];
      if (upload == null &&
          previousId != null &&
          !records.values.any((record) =>
              (record['attachment'] as Map?)?['id'] == previousId)) {
        throw const FormatException(
            'The attachment changed in another editor. Reopen this entry.');
      }
      if (upload != null && values != null) {
        final chunks =
            (upload.bytes.length + uploadChunkSize - 1) ~/ uploadChunkSize;
        if (chunks < 1 || chunks > 8)
          throw const FormatException('Choose a file up to 4 MiB.');
        values['attachment'] = {
          'id': version,
          'name': upload.name,
          'size': upload.bytes.length,
          'chunks': chunks
        };
        for (var index = 0; index < chunks; index++) {
          final start = index * uploadChunkSize;
          final end = (start + uploadChunkSize).clamp(0, upload.bytes.length);
          transaction.set(ref.doc(version!).collection('chunks').doc('$index'),
              {'data': Blob(Uint8List.sublistView(upload.bytes, start, end))});
        }
      }
      final retained = <String>{};
      for (final scope in Publication.values) {
        final destination = db.doc('${scope.path}/$entry');
        if (scope == audience && values != null) {
          transaction.set(destination, values);
          final file = values['attachment'] as Map?;
          if (file != null) retained.add(file['id'] as String);
        } else if (audience == Publication.draft && !unpublish) {
          final file = records[scope]?['attachment'] as Map?;
          if (file != null) retained.add(file['id'] as String);
        } else {
          transaction.delete(destination);
        }
      }
      final removed = <String>{};
      for (final record in records.values) {
        final file = record['attachment'] as Map?;
        final id = file?['id'] as String?;
        if (id == null || retained.contains(id) || !removed.add(id)) continue;
        for (var index = 0; index < (file!['chunks'] as int); index++) {
          transaction.delete(ref.doc(id).collection('chunks').doc('$index'));
        }
      }
    });
  }

  Stream<QuerySnapshot<Data>> members() =>
      db.collection('members').orderBy('addedAt', descending: true).snapshots();

  Stream<QuerySnapshot<Data>> familyEmails() => db
      .collection('familyEmails')
      .orderBy('addedAt', descending: true)
      .snapshots();

  Future<void> approveEmail(String email, String label) =>
      db.collection('familyEmails').doc(email).set({
        'label': label,
        'addedAt': FieldValue.serverTimestamp(),
      });

  Future<void> revokeEmail(String email) =>
      db.collection('familyEmails').doc(email).delete();

  Future<void> revokeLegacyMember(String uid) =>
      db.doc('members/$uid').delete();

  Future<ImportPreview> readGoodreads(List<int> bytes) async {
    final value =
        utf8.decode(bytes, allowMalformed: true).replaceFirst('\uFEFF', '');
    final existingRecords = await records('books');
    final existing = existingRecords.map((record) => record.id).toSet();
    String bookKey(String title, String author) =>
        '${title.trim().toLowerCase()}|${author.trim().toLowerCase()}';
    final names = existingRecords
        .expand((record) => ['en', 'pt'].map((lang) => bookKey(
            translation(record.data, lang, 'title'),
            translation(record.data, lang, 'subtitle'))))
        .toSet();
    final rows = const CsvToListConverter(shouldParseNumbers: false)
        .convert(value, eol: value.contains('\r\n') ? '\r\n' : '\n');
    if (rows.isEmpty) throw const FormatException('This CSV is empty.');
    final columns = rows.first
        .map((column) => column.toString().trim().toLowerCase())
        .toList();
    final candidates = <Data>[];
    var duplicates = 0;
    String cell(List<dynamic> row, String name) {
      final index = columns.indexOf(name);
      return index >= 0 && index < row.length
          ? row[index].toString().trim()
          : '';
    }

    if (!columns.contains('title') || !columns.contains('exclusive shelf')) {
      throw const FormatException(
          'Choose a Goodreads library export with Title and Exclusive Shelf columns.');
    }
    for (final row in rows.skip(1)) {
      if (cell(row, 'exclusive shelf').toLowerCase() != 'read') continue;
      final title = cell(row, 'title');
      final author = cell(row, 'author');
      final id = cell(row, 'book id');
      final slug = RegExp(r'^\d+$').hasMatch(id)
          ? 'goodreads-$id'
          : slugify('$title $author');
      if (title.isEmpty || slug.isEmpty) continue;
      if (!existing.add('books--$slug') || !names.add(bookKey(title, author))) {
        duplicates++;
        continue;
      }
      final rating = int.tryParse(cell(row, 'my rating'));
      final date = cell(row, 'date read').replaceAll('/', '-');
      candidates.add({
        'kind': 'books',
        'slug': slug,
        'language': 'en',
        'date': date,
        'en': {
          'title': title,
          'subtitle': author,
          'body': cell(row, 'my review')
        },
        'pt': {'title': '', 'subtitle': '', 'body': ''},
        if (rating != null && rating > 0 && rating <= 5) 'rating': rating,
        if (RegExp(r'^\d+$').hasMatch(id))
          'secondaryUrl': 'https://www.goodreads.com/book/show/$id',
      });
    }
    return ImportPreview(candidates, duplicates);
  }

  Future<void> importGoodreads(List<Data> books) async {
    for (var start = 0; start < books.length; start += 150) {
      final batch = db.batch();
      for (final data in books.skip(start).take(150)) {
        batch.set(db.doc('drafts/books--${data['slug']}'),
            {...data, 'updatedAt': FieldValue.serverTimestamp()});
      }
      await batch.commit();
    }
  }
}

class ImportPreview {
  const ImportPreview(this.books, this.duplicates);
  final List<Data> books;
  final int duplicates;
}
