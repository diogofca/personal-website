import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

class Place {
  const Place({
    this.id,
    required this.name,
    required this.country,
    required this.code,
    this.region = '',
    this.latitude,
    this.longitude,
  });
  final int? id;
  final String name, country, code, region;
  final double? latitude, longitude;

  String get label =>
      {name, region, country}.where((part) => part.isNotEmpty).join(', ');

  static Future<List<Place>> search(String input) async {
    final endpoint = Uri.https('geocoding-api.open-meteo.com', '/v1/search',
        {'name': input, 'count': '8', 'language': 'en', 'format': 'json'});
    final response =
        await http.get(endpoint).timeout(const Duration(seconds: 10));
    if (response.statusCode != 200)
      throw const FormatException('Place search is unavailable. Try again.');
    final result =
        jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    final hits =
        (result['results'] as List? ?? []).whereType<Map<String, dynamic>>();
    return [
      for (final hit in hits)
        if (hit['name'] is String &&
            hit['latitude'] is num &&
            hit['longitude'] is num &&
            hit['country_code'] is String)
          Place(
            id: hit['id'] as int?,
            name: hit['name'] as String,
            country: hit['country'] as String? ?? '',
            code: hit['country_code'] as String,
            region: hit['admin1'] as String? ?? '',
            latitude: (hit['latitude'] as num).toDouble(),
            longitude: (hit['longitude'] as num).toDouble(),
          ),
    ];
  }
}

class PlaceSearch extends StatefulWidget {
  const PlaceSearch(
      {super.key,
      required this.value,
      required this.onSelected,
      required this.enabled});
  final Place? value;
  final ValueChanged<Place> onSelected;
  final bool enabled;
  @override
  State<PlaceSearch> createState() => _PlaceSearchState();
}

class _PlaceSearchState extends State<PlaceSearch> {
  final search = TextEditingController();
  List<Place> results = [];
  bool searching = false;
  String? status;

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<void> lookup() async {
    if (searching || !widget.enabled) return;
    final text = search.text.trim();
    if (text.length < 2) {
      setState(() => status = 'Enter a town or city to search.');
      return;
    }
    setState(() {
      searching = true;
      status = null;
      results = [];
    });
    try {
      final locations = await Place.search(text);
      if (!mounted) return;
      setState(() {
        results = locations;
        if (locations.isEmpty)
          status =
              'No places found. Try adding a country, such as “Porto, Portugal”.';
      });
    } catch (_) {
      if (mounted)
        setState(() => status = 'Place search is unavailable. Try again.');
    } finally {
      if (mounted) setState(() => searching = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          TextField(
            controller: search,
            enabled: widget.enabled,
            maxLength: 120,
            decoration: const InputDecoration(
                labelText: 'Town or city', hintText: 'e.g. Porto, Portugal'),
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => lookup(),
          ),
          Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                onPressed: searching || !widget.enabled ? null : lookup,
                icon: const Icon(Icons.search),
                label: const Text('Find place'),
              )),
          if (searching) const LinearProgressIndicator(),
          if (status != null) Text(status!),
          for (final result in results)
            ListTile(
              title: Text(result.label),
              trailing: const Icon(Icons.add_location_alt_outlined),
              onTap: !widget.enabled
                  ? null
                  : () {
                      widget.onSelected(result);
                      setState(() {
                        results = [];
                        status = null;
                      });
                    },
            ),
          if (widget.value case final Place selection)
            ListTile(
                leading: const Icon(Icons.place),
                title: Text(selection.label),
                subtitle: Text(selection.latitude == null
                    ? 'Country highlight'
                    : 'Country highlight and city pin')),
          const Text('Place search by Open-Meteo and GeoNames.'),
        ],
      );
}
