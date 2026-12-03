import 'dart:ui' as ui;

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';

import 'places.dart';
import 'store.dart';

const local = bool.fromEnvironment('USE_EMULATORS', defaultValue: true);

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SemanticsBinding.instance.ensureSemantics();
  await Firebase.initializeApp(
      options: local
          ? const FirebaseOptions(
              apiKey: 'demo-local-key',
              appId: '1:1234567890:web:personal-website',
              messagingSenderId: '1234567890',
              projectId: 'demo-personal-website',
              authDomain: 'demo-personal-website.firebaseapp.com')
          : const FirebaseOptions(
              apiKey: String.fromEnvironment('FIREBASE_API_KEY'),
              appId: String.fromEnvironment('FIREBASE_APP_ID'),
              messagingSenderId:
                  String.fromEnvironment('FIREBASE_MESSAGING_SENDER_ID'),
              projectId: String.fromEnvironment('FIREBASE_PROJECT_ID'),
              authDomain: String.fromEnvironment('FIREBASE_AUTH_DOMAIN')));
  final auth = FirebaseAuth.instance;
  final firestore = FirebaseFirestore.instance;
  firestore.settings = const Settings(persistenceEnabled: false);
  if (local) {
    await auth.useAuthEmulator('127.0.0.1', 9099);
    firestore.useFirestoreEmulator('127.0.0.1', 8080);
  }
  await auth.setPersistence(Persistence.SESSION);
  runApp(ControlRoom(auth: auth, store: Store(firestore)));
}

class ControlRoom extends StatelessWidget {
  const ControlRoom({super.key, required this.auth, required this.store});
  final FirebaseAuth auth;
  final Store store;

  ThemeData theme(Brightness brightness) {
    final dark = brightness == Brightness.dark;
    return ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xff244a9b),
          brightness: brightness,
          surface: dark ? const Color(0xff27292b) : const Color(0xfffbfaf6),
        ),
        scaffoldBackgroundColor:
            dark ? const Color(0xff202121) : const Color(0xfff7f5ef),
        inputDecorationTheme:
            const InputDecorationTheme(border: OutlineInputBorder()));
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Control room',
        debugShowCheckedModeBanner: false,
        theme: theme(Brightness.light),
        darkTheme: theme(Brightness.dark),
        home: StreamBuilder<User?>(
            stream: auth.authStateChanges(),
            builder: (context, snapshot) {
              if (snapshot.connectionState == ConnectionState.waiting)
                return const Loading();
              final user = snapshot.data;
              if (user == null) return SignIn(auth: auth);
              return OwnerGate(
                  key: ValueKey(user.uid),
                  auth: auth,
                  store: store,
                  uid: user.uid);
            }),
      );
}

class Loading extends StatelessWidget {
  const Loading({super.key});
  @override
  Widget build(BuildContext context) =>
      const Scaffold(body: Center(child: CircularProgressIndicator()));
}

class SignIn extends StatefulWidget {
  const SignIn(
      {super.key,
      required this.auth,
      this.denied = false,
      this.problem = false});
  final FirebaseAuth auth;
  final bool denied;
  final bool problem;
  @override
  State<SignIn> createState() => _SignInState();
}

class _SignInState extends State<SignIn> {
  bool busy = false;
  String? error;

  Future<void> run(Future<dynamic> Function() action) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
    } catch (_) {
      if (mounted)
        setState(() => error = 'The sign-in operation could not be completed.');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
            child: SingleChildScrollView(
                padding: const EdgeInsets.all(24),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 450),
                  child: Card(
                      child: Padding(
                          padding: const EdgeInsets.all(28),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text('Control room',
                                  style: Theme.of(context)
                                      .textTheme
                                      .headlineLarge),
                              const SizedBox(height: 12),
                              Text(widget.problem
                                  ? 'Could not verify access. Sign out and try again.'
                                  : widget.denied
                                      ? 'This account does not have owner access.'
                                      : 'Sign in with the owner account to manage the website.'),
                              const SizedBox(height: 20),
                              if (widget.denied || widget.problem)
                                FilledButton(
                                    onPressed: busy
                                        ? null
                                        : () => run(widget.auth.signOut),
                                    child: const Text('Sign out'))
                              else ...[
                                FilledButton(
                                    onPressed: busy
                                        ? null
                                        : () => run(() => widget.auth
                                            .signInWithPopup(
                                                GoogleAuthProvider())),
                                    child: const Text('Continue with Google')),
                                if (local)
                                  OutlinedButton(
                                      onPressed: busy
                                          ? null
                                          : () => run(() => widget.auth
                                              .signInWithEmailAndPassword(
                                                  email:
                                                      'owner@preview.example',
                                                  password:
                                                      'Local-preview-only!')),
                                      child: const Text(
                                          'Use local preview owner')),
                              ],
                              if (error != null)
                                Padding(
                                    padding: const EdgeInsets.only(top: 10),
                                    child: Text(error!)),
                            ],
                          ))),
                ))),
      );
}

class OwnerGate extends StatefulWidget {
  const OwnerGate(
      {super.key, required this.auth, required this.store, required this.uid});
  final FirebaseAuth auth;
  final Store store;
  final String uid;
  @override
  State<OwnerGate> createState() => _OwnerGateState();
}

class _OwnerGateState extends State<OwnerGate> {
  late final Future<bool> owner = widget.store.isOwner(widget.uid);
  @override
  Widget build(BuildContext context) => FutureBuilder<bool>(
      future: owner,
      builder: (context, state) {
        if (state.connectionState == ConnectionState.waiting)
          return const Loading();
        if (state.data == true)
          return Dashboard(store: widget.store, auth: widget.auth);
        return SignIn(
            auth: widget.auth,
            denied: !state.hasError,
            problem: state.hasError);
      });
}

class Dashboard extends StatefulWidget {
  const Dashboard({super.key, required this.store, required this.auth});
  final Store store;
  final FirebaseAuth auth;
  @override
  State<Dashboard> createState() => _DashboardState();
}

class _DashboardState extends State<Dashboard> {
  String kind = 'home';
  late Future<List<Record>> entries = widget.store.records(kind);
  bool importing = false;
  Store get store => widget.store;

  void openKind(String value) => setState(() {
        kind = value;
        if (kind != 'members') entries = store.records(kind);
      });

  void toast(String message) => ScaffoldMessenger.of(context)
      .showSnackBar(SnackBar(content: Text(message)));

  Future<void> edit([Record? record]) async {
    final selected = kind;
    final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (context) =>
          Editor(store: store, kind: selected, record: record),
    ));
    if (mounted && changed == true) openKind(selected);
  }

  Future<void> importBooks() async {
    setState(() => importing = true);
    try {
      final result = await FilePicker.platform.pickFiles(
          type: FileType.custom, allowedExtensions: ['csv'], withData: true);
      final bytes = result?.files.single.bytes;
      if (bytes == null || !mounted) return;
      final preview = await store.readGoodreads(bytes);
      if (!mounted) return;
      final confirm = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
                title: const Text('Review Goodreads import'),
                content: SizedBox(
                    width: 440,
                    child: SingleChildScrollView(
                        child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                            '${preview.books.length} new read-shelf entries. ${preview.duplicates} duplicates skipped.'),
                        const SizedBox(height: 12),
                        for (final item in preview.books.take(12))
                          Text(translation(item, 'en', 'title')),
                        if (preview.books.length > 12)
                          Text('and ${preview.books.length - 12} more'),
                      ],
                    ))),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(context, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: preview.books.isEmpty
                          ? null
                          : () => Navigator.pop(context, true),
                      child: const Text('Save as drafts')),
                ],
              ));
      if (confirm != true) return;
      await store.importGoodreads(preview.books);
      if (!mounted) return;
      openKind('books');
      toast('Imported ${preview.books.length} drafts.');
    } catch (error) {
      if (mounted)
        toast(error is FormatException
            ? error.message
            : 'The import stopped. Reopen the CSV to review the remaining books.');
    } finally {
      if (mounted) setState(() => importing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final menu = {...kinds, 'members': 'Family access'};
    return Scaffold(
      appBar: AppBar(
        title: const Text('Control room'),
        actions: [
          if (local)
            const Padding(
                padding: EdgeInsets.symmetric(horizontal: 8),
                child: Center(child: Text('Local preview'))),
          IconButton(
              onPressed: widget.auth.signOut,
              icon: const Icon(Icons.logout),
              tooltip: 'Sign out'),
          const SizedBox(width: 8),
        ],
      ),
      body: Center(
          child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 1080),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 20, 20, 40),
                children: [
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final item in menu.entries)
                      ChoiceChip(
                          label: Text(item.value),
                          selected: kind == item.key,
                          onSelected: (_) => openKind(item.key)),
                  ]),
                  const SizedBox(height: 28),
                  Text(menu[kind]!,
                      style: Theme.of(context).textTheme.headlineMedium),
                  const SizedBox(height: 16),
                  if (kind == 'members')
                    Members(store: store)
                  else
                    FutureBuilder<List<Record>>(
                        future: entries,
                        builder: (context, state) {
                          if (state.hasError)
                            return const Text(
                                'Could not load content. Choose the section again to retry.');
                          if (state.connectionState != ConnectionState.done)
                            return const LinearProgressIndicator();
                          final records = state.data ?? [];
                          return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Align(
                                    alignment: Alignment.centerLeft,
                                    child: Wrap(
                                        spacing: 10,
                                        runSpacing: 8,
                                        children: [
                                          if (kind != 'home' || records.isEmpty)
                                            FilledButton.icon(
                                                onPressed: () => edit(),
                                                icon: const Icon(Icons.add),
                                                label: const Text('New entry')),
                                          if (kind == 'books')
                                            OutlinedButton.icon(
                                                onPressed: importing
                                                    ? null
                                                    : importBooks,
                                                icon: const Icon(
                                                    Icons.upload_file),
                                                label: const Text(
                                                    'Import Goodreads CSV')),
                                        ])),
                                const SizedBox(height: 14),
                                if (records.isEmpty)
                                  const Text(
                                      'There are no entries in this section.'),
                                for (final record in records)
                                  Card(
                                      child: ListTile(
                                    title: Text(record.title),
                                    subtitle: Text(record.hasDraft &&
                                            record.live != Publication.draft
                                        ? '${record.live.label} · Unpublished edits'
                                        : record.live.label),
                                    trailing: const Icon(Icons.edit_outlined),
                                    onTap: () => edit(record),
                                  )),
                              ]);
                        }),
                ],
              ))),
    );
  }
}

class Members extends StatefulWidget {
  const Members({super.key, required this.store});
  final Store store;
  @override
  State<Members> createState() => _MembersState();
}

class _MembersState extends State<Members> {
  final email = TextEditingController();
  final label = TextEditingController();
  late final emails = widget.store.familyEmails();
  late final legacy = widget.store.members();
  bool saving = false;
  String? note;

  @override
  void dispose() {
    email.dispose();
    label.dispose();
    super.dispose();
  }

  Future<void> approve() async {
    if (saving) return;
    final address = email.text.trim().toLowerCase();
    if (address.length > 254 ||
        !RegExp(r'^[a-z0-9._%+!-]+@[a-z0-9-]+([.][a-z0-9-]+)+$')
            .hasMatch(address)) {
      setState(() => note = 'Enter a valid email address.');
      return;
    }
    setState(() {
      saving = true;
      note = null;
    });
    try {
      await widget.store.approveEmail(address, label.text.trim());
      if (!mounted) return;
      email.clear();
      label.clear();
      setState(() => note = 'Email approved for family access.');
    } catch (_) {
      if (mounted) setState(() => note = 'Could not approve this email.');
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Future<void> revoke(String id, {required bool emailApproval}) async {
    final allowed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              title: const Text('Revoke family access?'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Revoke access')),
              ],
            ));
    if (allowed == true) {
      try {
        if (emailApproval) {
          await widget.store.revokeEmail(id);
        } else {
          await widget.store.revokeLegacyMember(id);
        }
      } catch (_) {
        if (mounted) setState(() => note = 'Could not revoke access.');
      }
    }
  }

  @override
  Widget build(BuildContext context) =>
      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text(
            'Add the exact address each person will use to sign in. They get family access once they verify that address.'),
        const SizedBox(height: 14),
        TextField(
            controller: email,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.email],
            onSubmitted: (_) => approve(),
            decoration: const InputDecoration(labelText: 'Family email')),
        const SizedBox(height: 10),
        TextField(
            controller: label,
            decoration:
                const InputDecoration(labelText: 'Name or label (optional)'),
            maxLength: 120),
        FilledButton(
            onPressed: saving ? null : approve,
            child: const Text('Approve email')),
        if (note != null) Text(note!),
        const SizedBox(height: 18),
        StreamBuilder<QuerySnapshot<Data>>(
            stream: emails,
            builder: (context, snapshot) {
              if (snapshot.hasError)
                return const Text('Could not load approved emails.');
              if (!snapshot.hasData) return const LinearProgressIndicator();
              final approved = snapshot.data!.docs;
              if (approved.isEmpty)
                return const Text('No email addresses approved yet.');
              return Column(children: [
                for (final item in approved)
                  Card(
                      child: ListTile(
                    title: Text((item.data()['label'] as String).isEmpty
                        ? item.id
                        : item.data()['label'] as String),
                    subtitle: (item.data()['label'] as String).isEmpty
                        ? null
                        : Text(item.id),
                    trailing: IconButton(
                        onPressed: () => revoke(item.id, emailApproval: true),
                        icon: const Icon(Icons.person_remove_outlined),
                        tooltip: 'Revoke email access'),
                  )),
              ]);
            }),
        StreamBuilder<QuerySnapshot<Data>>(
            stream: legacy,
            builder: (context, snapshot) {
              if (snapshot.hasError)
                return const Text('Could not load previous account approvals.');
              final members = snapshot.data?.docs ?? [];
              if (members.isEmpty) return const SizedBox.shrink();
              return Column(children: [
                const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Text('Previously approved accounts')),
                for (final member in members)
                  Card(
                      child: ListTile(
                    title: Text(member.data()['label'] as String),
                    subtitle: Text(member.id),
                    trailing: IconButton(
                        onPressed: () =>
                            revoke(member.id, emailApproval: false),
                        icon: const Icon(Icons.person_remove_outlined),
                        tooltip: 'Revoke access'),
                  )),
              ]);
            }),
      ]);
}

class Editor extends StatefulWidget {
  const Editor(
      {super.key, required this.store, required this.kind, this.record});
  final Store store;
  final String kind;
  final Record? record;
  @override
  State<Editor> createState() => _EditorState();
}

class _EditorState extends State<Editor> {
  final form = GlobalKey<FormState>();
  final fields = <String, TextEditingController>{};
  late String language;
  late String variant;
  late bool example;
  late bool familyOnly;
  Upload? upload;
  Place? place;
  bool busy = false;
  bool resetHero = false;
  String? error;
  Record? get record => widget.record;
  String get kind => widget.kind;

  @override
  void initState() {
    super.initState();
    final data = record?.data ?? {};
    for (final lang in ['en', 'pt']) {
      for (final key in ['title', 'subtitle', 'body']) {
        fields['$lang.$key'] =
            TextEditingController(text: translation(data, lang, key));
      }
      if (kind == 'home') {
        fields['$lang.imageAlt'] = TextEditingController(
          text: (data['imageAlt'] as Map?)?[lang] as String? ?? '',
        );
      }
    }
    for (final key in ['url', 'secondaryUrl', 'date', 'rating']) {
      fields[key] = TextEditingController(text: data[key]?.toString() ?? '');
    }
    language = data['language'] as String? ?? 'en';
    variant = data['variant'] as String? ?? 'article';
    example = data['example'] == true;
    familyOnly = data['visibility'] == 'family' ||
        (data['visibility'] != 'public' && record?.live != Publication.public);
    if (kind == 'travel' && data['country'] is String) {
      place = Place(
        name: translation(data, language, 'title'),
        country: translation(data, language, 'subtitle'),
        code: data['country'] as String,
        latitude: (data['latitude'] as num?)?.toDouble(),
        longitude: (data['longitude'] as num?)?.toDouble(),
      );
    }
  }

  @override
  void dispose() {
    for (final field in fields.values) {
      field.dispose();
    }
    super.dispose();
  }

  String read(String key) => fields[key]!.text.trim();

  String get visibility => familyOnly ? 'family' : 'public';
  Map? get existingFile =>
      resetHero ? null : record?.data['attachment'] as Map?;
  bool get hasImage =>
      kind == 'home' && (upload != null || existingFile != null);

  Data values(String slug) => {
        'kind': kind,
        'slug': slug,
        'language': language,
        'date': kind == 'travel'
            ? (record?.data['date'] as String? ??
                DateTime.now().toIso8601String())
            : kind == 'quotes'
                ? DateTime.now().toUtc().toIso8601String()
                : read('date'),
        'visibility': visibility,
        for (final lang in ['en', 'pt'])
          lang: {
            for (final key in ['title', 'subtitle', 'body'])
              key: read('$lang.$key'),
          },
        for (final key in ['url', 'secondaryUrl'])
          if (read(key).isNotEmpty) key: read(key),
        if (kind == 'writing') 'variant': variant,
        if (kind == 'travel' && place != null) 'country': place!.code,
        if (kind == 'travel' && place?.latitude != null)
          'latitude': place!.latitude,
        if (kind == 'travel' && place?.longitude != null)
          'longitude': place!.longitude,
        if ((kind == 'documents' || kind == 'home') && existingFile != null)
          'attachment': existingFile,
        if (hasImage)
          'imageAlt': {
            for (final lang in ['en', 'pt']) lang: read('$lang.imageAlt')
          },
        if (kind == 'books' && read('rating').isNotEmpty)
          'rating': int.parse(read('rating')),
        if (local && example) 'example': true,
      };

  String? validatePublication() {
    if (kind == 'travel' && place == null)
      return 'Find and select a town or city.';
    if (kind == 'documents' && upload == null && existingFile == null)
      return 'Choose a file to attach.';
    if (read('$language.title').isEmpty)
      return kind == 'quotes'
          ? 'Write the quote in its original language.'
          : 'Add a title in the original language.';
    if (kind == 'writing' && variant == 'link' && read('url').isEmpty)
      return 'Add the link for this post.';
    return null;
  }

  Future<void> save(Publication audience) async {
    if (!form.currentState!.validate()) return;
    final problem = validatePublication();
    if (problem != null) {
      setState(() => error = problem);
      return;
    }
    final suggested = place?.id != null
        ? 'place-${place!.id}'
        : slugify(read('$language.title'));
    final slug = record?.data['slug'] as String? ??
        (kind == 'home' ? 'profile' : suggested);
    final id = '$kind--$slug';
    if (slug.isEmpty) {
      setState(() => error = 'Use at least one letter or number in the title.');
      return;
    }
    await run(() async {
      if (record == null && await widget.store.exists(id))
        throw const FormatException(
            'An entry with this title already exists. Choose a different title.');
      await widget.store.save(id, values(slug), audience, upload: upload);
    });
  }

  void selectPlace(Place selection) {
    setState(() {
      place = selection;
      error = null;
      for (final lang in ['en', 'pt']) {
        fields['$lang.title']!.text = selection.name;
        fields['$lang.subtitle']!.text = selection.country;
        fields['$lang.body']!.clear();
      }
    });
  }

  Future<void> chooseFile() async {
    try {
      final homeImage = kind == 'home';
      final result = await FilePicker.platform.pickFiles(
        withData: true,
        type: homeImage ? FileType.custom : FileType.any,
        allowedExtensions: homeImage ? ['jpg', 'jpeg', 'png', 'webp'] : null,
      );
      if (!mounted || result == null) return;
      final file = result.files.single;
      final bytes = file.bytes;
      final name = file.name.replaceAll(RegExp(r'[\\/\x00-\x1f]'), '_').trim();
      if (bytes == null ||
          bytes.isEmpty ||
          bytes.length > uploadLimit ||
          name.isEmpty ||
          name.length > 180) {
        setState(() => error =
            'Choose a nonempty file up to 4 MiB with a filename of 180 characters or less.');
        return;
      }
      if (homeImage) {
        if (!RegExp(r'\.(jpg|jpeg|png|webp)$', caseSensitive: false)
            .hasMatch(name)) {
          setState(() => error = 'Choose a JPG, PNG, or WebP image.');
          return;
        }
        try {
          final codec = await ui.instantiateImageCodec(bytes,
              targetWidth: 480, allowUpscaling: false);
          codec.dispose();
        } catch (_) {
          if (mounted)
            setState(() => error = 'This image could not be opened.');
          return;
        }
        if (!mounted) return;
      }
      setState(() {
        upload = Upload(name, bytes);
        resetHero = false;
        error = null;
        if (!homeImage && read('$language.title').isEmpty) {
          fields['$language.title']!.text =
              name.replaceFirst(RegExp(r'\.[^.]+$'), '').replaceAll('_', ' ');
        }
      });
    } catch (_) {
      if (mounted) setState(() => error = 'Could not open the file picker.');
    }
  }

  Future<void> run(Future<void> Function() task) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await task();
      if (mounted) Navigator.of(context).pop(true);
    } catch (exception) {
      if (mounted)
        setState(() {
          busy = false;
          error = exception is FormatException
              ? exception.message
              : 'Could not save your changes. Try again.';
        });
    }
  }

  Widget field(String name, String label,
          {int lines = 1, int? length, FormFieldValidator<String>? validate}) =>
      Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextFormField(
            controller: fields[name],
            decoration: InputDecoration(
                labelText: label, alignLabelWithHint: lines > 1),
            maxLines: lines,
            maxLength: length,
            validator: validate,
          ));

  String? checkUrl(String? input) {
    final text = input?.trim() ?? '';
    if (text.isEmpty) return null;
    final uri = Uri.tryParse(text);
    return uri != null &&
            {'http', 'https'}.contains(uri.scheme) &&
            uri.host.isNotEmpty
        ? null
        : 'Enter an HTTP or HTTPS address.';
  }

  String? checkDate(String? value) {
    final text = value?.trim() ?? '';
    if (text.isEmpty || RegExp(r'^\d{4}$').hasMatch(text)) return null;
    final parsed = DateTime.tryParse(text);
    if (parsed != null &&
        RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(text) &&
        parsed.toIso8601String().startsWith(text)) return null;
    return 'Use YYYY or YYYY-MM-DD.';
  }

  String? numberIn(String? value, double minimum, double maximum,
      {bool integer = false}) {
    final text = value?.trim() ?? '';
    if (text.isEmpty) return null;
    final number = integer ? int.tryParse(text) : double.tryParse(text);
    return number != null && number >= minimum && number <= maximum
        ? null
        : 'Enter a value between $minimum and $maximum.';
  }

  Future<void> preview() => showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
            title: const Text('Preview'),
            content: SizedBox(
                width: 620,
                child: SingleChildScrollView(
                    child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (kind == 'home' && upload != null)
                      Image.memory(upload!.bytes,
                          height: 180, fit: BoxFit.contain),
                    for (final lang in ['en', 'pt'])
                      if (read('$lang.title').isNotEmpty) ...[
                        Text(lang == 'en' ? 'English' : 'Português',
                            style: Theme.of(context).textTheme.labelLarge),
                        Text(read('$lang.title'),
                            style: Theme.of(context).textTheme.headlineSmall),
                        Text(read('$lang.subtitle')),
                        MarkdownBody(
                            data: read('$lang.body'),
                            imageBuilder: (uri, title, alt) => Text(alt ?? '')),
                        const SizedBox(height: 18),
                      ],
                  ],
                ))),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Close'))
            ],
          ));

  Future<void> remove() async {
    final confirm = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              title: const Text('Delete this entry?'),
              content: const Text(
                  'This removes the draft and any published version.'),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Delete entry')),
              ],
            ));
    if (confirm == true && mounted)
      await run(() => widget.store.delete(record!.id));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
            title: Text(
                '${kinds[kind]} · ${record == null ? 'New entry' : 'Edit entry'}')),
        body: Center(
            child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 830),
                child: Form(
                  key: form,
                  child: ListView(
                      padding: const EdgeInsets.fromLTRB(20, 18, 20, 40),
                      children: [
                        if (record != null)
                          Text('Live status: ${record!.live.label}'),
                        SwitchListTile(
                          title: const Text('Family only'),
                          subtitle: Text(familyOnly
                              ? 'Available to approved family accounts after publishing.'
                              : 'Available to everyone after publishing.'),
                          value: familyOnly,
                          onChanged: busy
                              ? null
                              : (value) => setState(() => familyOnly = value),
                          contentPadding: EdgeInsets.zero,
                        ),
                        const SizedBox(height: 10),
                        if (kind == 'travel')
                          PlaceSearch(
                              value: place,
                              onSelected: selectPlace,
                              enabled: !busy),
                        if (kind == 'home' || kind == 'documents')
                          Card(
                              child: ListTile(
                            leading: Icon(kind == 'home'
                                ? Icons.image_outlined
                                : Icons.attach_file),
                            title: Text(upload?.name ??
                                existingFile?['name'] as String? ??
                                (kind == 'home'
                                    ? 'Default homepage illustration'
                                    : 'Choose a document')),
                            subtitle: Text(kind == 'home'
                                ? 'Homepage image · JPG, PNG or WebP · up to 4 MiB'
                                : 'Up to 4 MiB'),
                            trailing: OutlinedButton(
                              onPressed: busy ? null : chooseFile,
                              child: Text(kind == 'home'
                                  ? (hasImage
                                      ? 'Replace image'
                                      : 'Choose image')
                                  : (upload == null && existingFile == null
                                      ? 'Choose file'
                                      : 'Replace file')),
                            ),
                          )),
                        if (hasImage)
                          Align(
                            alignment: Alignment.centerLeft,
                            child: TextButton(
                              onPressed: busy
                                  ? null
                                  : () => setState(() {
                                        upload = null;
                                        resetHero = true;
                                      }),
                              child: const Text('Use the default illustration'),
                            ),
                          ),
                        if (kind != 'travel')
                          DropdownButtonFormField<String>(
                              initialValue: language,
                              decoration: const InputDecoration(
                                  labelText: 'Original language'),
                              items: const [
                                DropdownMenuItem(
                                    value: 'en', child: Text('English')),
                                DropdownMenuItem(
                                    value: 'pt', child: Text('Português'))
                              ],
                              onChanged: busy
                                  ? null
                                  : (value) =>
                                      setState(() => language = value!)),
                        for (final lang in ['en', 'pt'])
                          if (kind != 'travel') ...[
                            Padding(
                                padding:
                                    const EdgeInsets.only(top: 22, bottom: 10),
                                child: Text(
                                    lang == 'en' ? 'English' : 'Português',
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleLarge)),
                            field('$lang.title',
                                kind == 'quotes' ? 'Quote' : 'Title',
                                lines: kind == 'quotes' ? 3 : 1, length: 180),
                            field(
                                '$lang.subtitle',
                                kind == 'quotes'
                                    ? 'Attribution (optional)'
                                    : kind == 'books'
                                        ? 'Author'
                                        : 'Subtitle',
                                length: kind == 'quotes' ? 80 : 600),
                            if (hasImage)
                              field('$lang.imageAlt',
                                  'Image description (optional)',
                                  length: 240),
                            if (kind != 'quotes')
                              field(
                                  '$lang.body',
                                  kind == 'books'
                                      ? 'Reading notes (Markdown)'
                                      : 'Body (Markdown)',
                                  lines: 6,
                                  length: 50000),
                          ],
                        if (kind == 'writing') ...[
                          DropdownButtonFormField<String>(
                              initialValue: variant,
                              decoration:
                                  const InputDecoration(labelText: 'Post type'),
                              items: const [
                                DropdownMenuItem(
                                    value: 'article', child: Text('Article')),
                                DropdownMenuItem(
                                    value: 'link',
                                    child: Text('Link with commentary'))
                              ],
                              onChanged: busy
                                  ? null
                                  : (value) =>
                                      setState(() => variant = value!)),
                          const SizedBox(height: 12),
                        ],
                        if (kind == 'writing' || kind == 'projects')
                          field(
                              'url',
                              kind == 'projects'
                                  ? 'GitHub repository URL'
                                  : 'External URL',
                              validate: checkUrl),
                        if (kind == 'projects' || kind == 'books')
                          field(
                              'secondaryUrl',
                              kind == 'projects'
                                  ? 'README URL'
                                  : 'Goodreads URL',
                              validate: checkUrl),
                        if (kind == 'writing' || kind == 'books')
                          field('date', kind == 'books' ? 'Date read' : 'Date',
                              validate: checkDate),
                        if (kind == 'books')
                          field('rating', 'Rating out of 5 (optional)',
                              validate: (value) =>
                                  numberIn(value, 1, 5, integer: true)),
                        if (local && example)
                          CheckboxListTile(
                              value: example,
                              onChanged: (value) =>
                                  setState(() => example = value!),
                              title: const Text('Mark as preview example'),
                              contentPadding: EdgeInsets.zero),
                        if (error != null)
                          Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: Text(error!,
                                  style: TextStyle(
                                      color: Theme.of(context)
                                          .colorScheme
                                          .error))),
                        if (busy) const LinearProgressIndicator(),
                        const SizedBox(height: 8),
                        Wrap(spacing: 8, runSpacing: 8, children: [
                          if (kind != 'travel')
                            OutlinedButton(
                                onPressed: busy ? null : preview,
                                child: const Text('Preview')),
                          OutlinedButton(
                              onPressed:
                                  busy ? null : () => save(Publication.draft),
                              child: const Text('Save draft')),
                          FilledButton(
                              onPressed: busy
                                  ? null
                                  : () => save(familyOnly
                                      ? Publication.family
                                      : Publication.public),
                              child: Text(familyOnly
                                  ? 'Publish for family'
                                  : 'Publish publicly')),
                          if (record != null &&
                              record!.live != Publication.draft)
                            TextButton(
                                onPressed: busy
                                    ? null
                                    : () => run(
                                        () => widget.store.unpublish(record!)),
                                child: const Text('Unpublish')),
                          if (record != null)
                            TextButton(
                                onPressed: busy ? null : remove,
                                child: const Text('Delete')),
                        ]),
                        if (record?.data['slug'] != null)
                          TextButton.icon(
                              onPressed: () => Clipboard.setData(ClipboardData(
                                  text: record!.data['slug'] as String)),
                              icon: const Icon(Icons.copy),
                              label: const Text('Copy entry slug')),
                      ]),
                ))),
      );
}
