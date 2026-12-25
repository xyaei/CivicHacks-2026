from app.services.aggregations import crime_categories, crime_clause


def test_one_or_several_categories():
    assert crime_categories(None) == []
    assert crime_categories("Assault") == ["Assault"]
    assert crime_categories("Assault,Robbery, Assault") == ["Assault", "Robbery"]
    assert crime_categories("Not a category") == []


def test_unknown_names_do_not_filter():
    assert crime_clause("nothing") is None
